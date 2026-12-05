// Attached images made ready for the model as they upload (Stage 4.6b, D213; after pi-pocket (MIT) a02496d0 "send
// attached images faster" and 2c24151a "two at a time, sends first, and a changed file read again",
// src/server/model-images.ts). Preparing an image (decode, orient, resize, re-encode: the server's processor,
// src/image-processor.ts) takes up to about a second for a large photo (Photon; pi-images about 0.2 s), so it starts once the upload is stored (src/upload.ts prepareAhead), while
// the person still writes, and the message that sends it finds it ready (forMessage -> get). One ModelImages per server
// (openAgent: agent.modelImages), shared by every project's Uploads and PiP's.
// - At most PREP_AT_ONCE preparations run at a time, server-wide, each place on its own processor (its own worker
//   thread, which exits after 30 s idle): two large photos are made side by side, never twenty at once.
// - Uploads wait at most PREP_AHEAD deep (one past it is made by the send that needs it); a send's image goes ahead of
//   every upload still waiting (after earlier sends' images), and a waiting upload of an image the send needs is made
//   then as the send's, with the bytes the send read.
// - A prepared image is keyed by its file (absolute path) and the model's limits (another model may want another
//   size), and used only for the file it was made from: the same stamp (size and mtime, fileInfo) and the same bytes
//   (sha256 of what the send read; an mtime can be set back). A changed file is made again.
// - Kept least recently used first out, at most PREP_KEEP_BYTES of base64 and PREP_KEEP images; a session's go when it
//   is deleted (forget). Nothing is written anywhere: memory only, lost on a restart (the send makes them then).
import { createHash } from "node:crypto";
import type { ImageLimits, ImageProcessor, PreparedImage } from "@earendil-works/pi-durable/tools";

/**
 * Preparations at once, server-wide. Decoding a large photo takes hundreds of MB for a moment: pi-pocket measured 20
 * uploads made at once at 4.8 GB, two at a time 0.9 GB.
 */
export const PREP_AT_ONCE = 2;
/** Upload preparations waiting their turn, at most; one past it is made when its message goes. */
export const PREP_AHEAD = 24;
/** Prepared images kept: their base64 (each at most MODEL_IMAGE_MAX_B64, 2 MiB) and how many. */
export const PREP_KEEP_BYTES = 48 * 1024 * 1024;
export const PREP_KEEP = 64;

/** An image as read: its bytes, type (sniffed) and its file's stamp taken before the read (fileStamp). */
export type PrepSource = { bytes: Uint8Array; mime: string; stamp: string };
/** Whose (the session whose uploads folder holds the file), which file (its absolute path) and for which limits. */
export type PrepKey = { session: string; path: string; limits: ImageLimits };
export type PrepOptions = {
  /** A new processor for a place (the server: ServerImages.processor(), one worker thread each); made on first use. */
  processor: () => Promise<ImageProcessor>;
  /** Tests lower these. */
  atOnce?: number; ahead?: number; keepBytes?: number; keep?: number;
};
/** How many run, wait, are kept, and the kept base64 bytes. */
export type PrepWork = { running: number; waiting: number; ready: number; bytes: number };

/** A file's stamp as the file helper's fileInfo gives it: another size or mtime is another file. */
export const fileStamp = (info: { size?: unknown; mtimeMs?: unknown } | undefined) => `${Number(info?.size)}:${Number(info?.mtimeMs)}`;
const digestOf = (b: Uint8Array) => createHash("sha256").update(b).digest("base64");
const keyOf = (k: PrepKey) => `${k.path}\0${k.limits.maxWidth}x${k.limits.maxHeight}:${k.limits.maxBytes}`;

type Made = { digest: string; image: PreparedImage };
type Job = { send: boolean; start: (slot: number) => void; cancel: () => void };
/** `job` while it waits for a place; `size` (its base64 length) once made and kept. */
type Entry = { session: string; stamp: string; made: Promise<Made | undefined>; job?: Job; size: number };

export class ModelImages {
  readonly #o: Required<PrepOptions>;
  readonly #busy: boolean[];
  readonly #procs: (Promise<ImageProcessor> | undefined)[];
  readonly #queue: Job[] = [];
  readonly #entries = new Map<string, Entry>(); // oldest use first
  #bytes = 0;
  #ready = 0;

  constructor(o: PrepOptions) {
    this.#o = { atOnce: PREP_AT_ONCE, ahead: PREP_AHEAD, keepBytes: PREP_KEEP_BYTES, keep: PREP_KEEP, ...o };
    this.#busy = Array.from({ length: Math.max(1, this.#o.atOnce) }, () => false);
    this.#procs = this.#busy.map(() => undefined);
  }

  /** The place's processor (one that failed to start is made again next time). */
  #processor(slot: number): Promise<ImageProcessor> {
    return (this.#procs[slot] ??= this.#o.processor().catch((e) => { this.#procs[slot] = undefined; throw e; }));
  }

  /**
   * Runs `work` on a free place, now or in its turn: a send's work goes after the sends' already waiting and before
   * every upload's. `started`: it took a place at once.
   */
  #turn(work: (p: ImageProcessor) => Promise<Made | undefined>, send: boolean): { done: Promise<Made | undefined>; job: Job; started: boolean } {
    let job!: Job;
    const done = new Promise<Made | undefined>((resolve, reject) => {
      job = {
        send,
        start: (slot) => {
          this.#busy[slot] = true;
          this.#processor(slot).then(work).then(resolve, reject).finally(() => { this.#busy[slot] = false; this.#next(); });
        },
        cancel: () => resolve(undefined),
      };
    });
    const free = this.#busy.indexOf(false);
    if (free >= 0) { job.start(free); return { done, job, started: true }; }
    const at = send ? this.#queue.findIndex((j) => !j.send) : -1;
    this.#queue.splice(at < 0 ? this.#queue.length : at, 0, job);
    return { done, job, started: false };
  }
  #next(): void {
    const free = this.#busy.indexOf(false);
    if (free >= 0) this.#queue.shift()?.start(free);
  }

  #keep(k: string, entry: Entry, made: Promise<Made | undefined>): void {
    entry.made = made.catch(() => undefined);
    this.#entries.set(k, entry);
    void entry.made.then((m) => {
      if (this.#entries.get(k) !== entry) return; // dropped or replaced meanwhile
      if (!m) { this.#entries.delete(k); return; } // a failure is not kept: the send tries again
      entry.size = m.image.data.length;
      this.#bytes += entry.size;
      this.#ready++;
      this.#touch(k, entry);
      for (const [ok, oe] of this.#entries) {
        if (this.#bytes <= this.#o.keepBytes && this.#ready <= this.#o.keep) break;
        if (oe.size > 0 && oe !== entry) this.#drop(ok, oe);
      }
    });
  }
  /** Most recently used now. */
  #touch(k: string, e: Entry): void { this.#entries.delete(k); this.#entries.set(k, e); }
  #drop(k: string, e: Entry): void {
    if (this.#entries.get(k) === e) this.#entries.delete(k);
    if (e.size > 0) { this.#bytes -= e.size; this.#ready--; e.size = 0; }
    if (e.job) {
      const i = this.#queue.indexOf(e.job);
      if (i >= 0) this.#queue.splice(i, 1);
      e.job.cancel();
      e.job = undefined;
    }
  }
  #waitingUploads(): number { let n = 0; for (const j of this.#queue) if (!j.send) n++; return n; }

  /**
   * Start making an uploaded image ready for the model (src/upload.ts prepareAhead). With a place free now it uses `src`,
   * the bytes just stored; one that waits lets them go and reads its file again (`read`) when its turn comes. false:
   * not taken (the same file is already made or on its way; PREP_AHEAD uploads wait already: its send makes it).
   */
  ahead(key: PrepKey, src: PrepSource, read: () => Promise<PrepSource | undefined>): boolean {
    const k = keyOf(key), had = this.#entries.get(k);
    if (had && had.stamp === src.stamp) return false;
    if (!this.#busy.includes(false) && this.#waitingUploads() >= this.#o.ahead) return false;
    if (had) this.#drop(k, had);
    let held: PrepSource | undefined = src;
    const entry: Entry = { session: key.session, stamp: src.stamp, made: Promise.resolve(undefined), size: 0 };
    const { done, job, started } = this.#turn(async (p) => {
      entry.job = undefined;
      const s = held ?? await read();
      held = undefined;
      if (!s) return undefined;
      entry.stamp = s.stamp;
      const digest = digestOf(s.bytes);
      const image = await p.prepare(s.bytes, s.mime, key.limits);
      return image ? { digest, image } : undefined;
    }, false);
    if (!started) { held = undefined; entry.job = job; }
    this.#keep(k, entry, done);
    return true;
  }

  /**
   * An attached image as the model gets it (forMessage): `src` as the send read it. The one made at upload when it was
   * made from this file as it is (the same stamp and bytes), else made now as a send's (ahead of the uploads waiting;
   * one still waiting is taken over). undefined: the processor cannot make it (or cannot start).
   */
  async get(key: PrepKey, src: PrepSource): Promise<PreparedImage | undefined> {
    const k = keyOf(key), digest = digestOf(src.bytes);
    const had = this.#entries.get(k);
    if (had && !had.job && had.stamp === src.stamp) {
      const m = await had.made;
      if (m && m.digest === digest && this.#entries.get(k) === had) { this.#touch(k, had); return m.image; }
    }
    const now = this.#entries.get(k);
    if (now) this.#drop(k, now);
    const entry: Entry = { session: key.session, stamp: src.stamp, made: Promise.resolve(undefined), size: 0 };
    const { done } = this.#turn(async (p) => {
      const image = await p.prepare(src.bytes, src.mime, key.limits);
      return image ? { digest, image } : undefined;
    }, true);
    this.#keep(k, entry, done);
    return (await entry.made)?.image;
  }

  /** A deleted session's images go (one being made is not kept); its waiting uploads are not made. */
  forget(session: string): void {
    for (const [k, e] of [...this.#entries]) if (e.session === session) this.#drop(k, e);
  }

  work(): PrepWork {
    return { running: this.#busy.filter(Boolean).length, waiting: this.#queue.length, ready: this.#ready, bytes: this.#bytes };
  }
}
