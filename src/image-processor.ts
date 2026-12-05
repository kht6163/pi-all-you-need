// The server's image processor (Stage 9.6e, D452): what prepares images for the model, the read tool's
// (src/read-images.ts) and attached ones (src/model-images.ts, Uploads). pi-durable 1.8.0's pi-images
// (createNodePiImages, @earendil-works/pi-images: a small WebAssembly library that streams PNG rows and decodes a
// JPEG at a reduced size) by default: a 12-megapixel JPEG fits 2000x2000 in about 0.2 s with an 18 MiB peak, against
// Photon's 1.4 s and 229 MiB (pi-durable's measure; Stage 9.6e's own in .wt/notes/9.6/P3.md). Photon
// (createNodePhotonImages) stays as the fallback: when pi-images' WebAssembly is not installed (a log line at start),
// or when pi-images fails on the server's first images, before it prepared one (its wasm does not load, its worker
// and the calling-thread fallback pi-durable makes both fail): that image is made again with Photon, and Photon
// prepares every image from then on (one log line). Once pi-images has prepared an image, a failure is the image's.
// Both processors share pi-durable's one format policy (images/encode.js), so the choice changes speed and memory,
// not what the model gets: the same types, sizes and notes.
// Each processor() is a worker thread of its own (started on its first image, gone 30 s after its last, unref'd while
// idle so it never keeps a process alive; pi-durable exposes no way to end it sooner). One ServerImages per server
// (openAgent), so the choice and the fallback are made once. No new host execution, no egress, no switch.
import { createRequire } from "node:module";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import { createNodePiImages } from "@earendil-works/pi-durable/images/pi-images/node";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";

export type ImagesKind = "pi-images" | "photon" | "none";

/** Whether `file` resolves from where pi-durable's `entry` loads it (so a missing package shows at start). */
const resolves = (entry: string, file: string) => {
  try { createRequire(import.meta.resolve(entry)).resolve(file); return true; } catch { return false; }
};
/** Whether pi-images' WebAssembly resolves where pi-durable loads it from. */
export const piImagesPresent = () => resolves("@earendil-works/pi-durable/images/pi-images/node", "@earendil-works/pi-images/pi-images.wasm");
/** Whether Photon's WebAssembly resolves where pi-durable loads it from. */
export const photonPresent = () => resolves("@earendil-works/pi-durable/images/node", "@silvia-odwyer/photon/photon_rs_bg.wasm");

export type ServerImagesOptions = {
  log: (line: string) => void;
  /** Seams (tests): the processors' factories and whether each is installed. */
  piImages?: () => Promise<ImageProcessor>;
  photon?: () => Promise<ImageProcessor>;
  piImagesPresent?: () => boolean;
  photonPresent?: () => boolean;
};

export class ServerImages {
  readonly #o: ServerImagesOptions;
  readonly #photonPresent: boolean;
  #kind: ImagesKind;
  /** pi-images prepared an image once: a later failure is the image's. */
  #worked = false;

  constructor(o: ServerImagesOptions) {
    this.#o = o;
    this.#photonPresent = (o.photonPresent ?? photonPresent)();
    const pi = (o.piImagesPresent ?? piImagesPresent)();
    this.#kind = pi ? "pi-images" : this.#photonPresent ? "photon" : "none";
    if (!pi && this.#photonPresent) o.log("images: pi-images' WebAssembly (@earendil-works/pi-images) is missing; images are prepared with Photon");
  }

  /** Which processor prepares images now ("none": neither is installed). */
  get kind(): ImagesKind { return this.#kind; }

  /** A new processor (a worker thread of its own, started on its first image), the server's kind at each image. */
  async processor(): Promise<ImageProcessor> {
    let pi: Promise<ImageProcessor> | undefined, photon: Promise<ImageProcessor> | undefined;
    const piOf = () => (pi ??= (this.#o.piImages ?? (() => createNodePiImages()))().catch((e) => { pi = undefined; throw e; }));
    const photonOf = () => (photon ??= (this.#o.photon ?? (() => createNodePhotonImages()))().catch((e) => { photon = undefined; throw e; }));
    return {
      prepare: async (bytes, mimeType, limits) => {
        if (this.#kind !== "pi-images") return (await photonOf()).prepare(bytes, mimeType, limits);
        try {
          const r = await (await piOf()).prepare(bytes, mimeType, limits);
          this.#worked = true;
          return r;
        } catch (e) {
          if (this.#worked || !this.#photonPresent) throw e;
          // pi-images has not prepared one image yet: perhaps it cannot run here. Photon decides: if it makes this
          // image, pi-images is set aside for the server's life; if it fails too, the image is the trouble.
          let r;
          try { r = await (await photonOf()).prepare(bytes, mimeType, limits); } catch { throw e; }
          if (this.#kind === "pi-images" && !this.#worked) {
            this.#kind = "photon";
            this.#o.log(`images: pi-images failed before preparing any image (${e instanceof Error ? e.message : String(e)}); images are prepared with Photon from now on`);
          }
          return r;
        }
      },
    };
  }
}
