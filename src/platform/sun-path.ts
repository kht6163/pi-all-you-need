// The length of a unix socket's path (Stage 10.5g, D519; the wave 10.5 design stage-2-3.md §2.2): `struct sockaddr_un`'s
// sun_path is 108 bytes on Linux and 104 on macOS, the terminating NUL included — a longer path cannot be bound or
// connected to. OpenSSH's master (mux.c muxserver_listen) binds its ControlPath with a temporary suffix first ("." and
// 16 random characters: 17 bytes) and links it into place after listen; its unix_listener refuses a path of
// sizeof(sun_path) bytes or more ("too long for Unix domain socket"). So a ControlPath may be 90 bytes on Linux, 86 on
// macOS; a forward's socket (-L <socket>:…) and the login relay's (Bun.listen) take the whole 107 / 103.
// Node built-ins only (the platform layer).
import { hostOs, type Os } from "./index.ts";

/** sizeof(sockaddr_un.sun_path) per OS. */
export const SUN_PATH_SIZE: Readonly<Record<Os, number>> = { linux: 108, darwin: 104 };
/** What OpenSSH's master appends to its ControlPath while it binds (mux.c: "%s.%s" with 16 random characters). */
export const SSH_BIND_SUFFIX = 17;

/** sun_path's size here (another OS: the smaller of the two). */
export const sunPathSize = (os: Os | undefined = hostOs()): number => (os ? SUN_PATH_SIZE[os] : Math.min(...Object.values(SUN_PATH_SIZE)));
/** The longest unix socket path in bytes (its NUL not counted): 107 on Linux, 103 on macOS. */
export const unixSocketMax = (os?: Os): number => sunPathSize(os) - 1;
/** The longest ssh ControlPath in bytes (unixSocketMax less the master's bind suffix): 90 on Linux, 86 on macOS. */
export const controlPathMax = (os?: Os): number => unixSocketMax(os) - SSH_BIND_SUFFIX;
/** Whether `path` (UTF-8 bytes) is at most `max`. */
export const pathFits = (path: string, max: number): boolean => Buffer.byteLength(path) <= max;
