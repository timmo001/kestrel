/**
 * How much more a btrfs folder can safely take. A btrfs disk can be out of
 * room while statfs still reports free space: once every chunk is allocated
 * to data, metadata can't grow and writes fail with ENOSPC. So the room that
 * counts is what's left inside the data chunks plus what's unallocated above
 * a reserve. It's read from sysfs, which any user can read. Anywhere that
 * isn't btrfs, or can't be read, there's no answer and the disk's own free
 * space stands.
 *
 * @module
 */
// oxlint-disable-next-line timmo-effect/prefer-platform-services -- Effect's FileSystem can't read a mount's device or sysfs
import { readFile, readdir, realpath } from "node:fs/promises";

/** Kept unallocated so metadata can always grow, in bytes. */
export const unallocatedReserve = 8 * 1024 ** 3;

const sysfs = "/sys/fs/btrfs";

const number = async (file: string) =>
  Number((await readFile(file, "utf8")).trim());

/** The names in a folder, none when it can't be read. */
const names = (folder: string): Promise<Array<string>> =>
  readdir(folder).catch(() => []);

/** The sysfs folder of the btrfs filesystem a folder is on. */
const filesystemOf = async (folder: string) => {
  const target = await realpath(folder);
  const mounts = (await readFile("/proc/self/mountinfo", "utf8")).split("\n");
  let best: { point: string; type: string; source: string } | undefined;

  for (const line of mounts) {
    const [front = "", back = ""] = line.split(" - ");
    const [type = "", source = ""] = back.split(" ");

    const point = (front.split(" ")[4] ?? "").replaceAll(
      /\\(\d{3})/g,
      (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)),
    );

    if (
      (point === "/" || target === point || target.startsWith(`${point}/`)) &&
      point.length >= (best?.point.length ?? 0)
    ) {
      best = { point, type, source };
    }
  }

  if (best?.type !== "btrfs") return undefined;

  // The mount's device, which may be a mapper link, as sysfs names it
  const name = (await realpath(best.source)).split("/").pop() ?? "";

  for (const fsid of await readdir(sysfs)) {
    const devices = await names(`${sysfs}/${fsid}/devices`);

    if (devices.includes(name)) return `${sysfs}/${fsid}`;
  }

  return undefined;
};

/**
 * Bytes a folder can take before the filesystem's unallocated space falls
 * below the reserve, or `undefined` when it isn't on a readable btrfs.
 */
export const spare = async (folder: string) => {
  try {
    const root = await filesystemOf(folder);

    if (root === undefined) return undefined;

    const devices = await readdir(`${root}/devices`);

    const sizes = await Promise.all(
      devices.map((name) => number(`${root}/devices/${name}/size`)),
    );

    const allocated = await Promise.all(
      ["data", "metadata", "system"].map((kind) =>
        number(`${root}/allocation/${kind}/disk_total`),
      ),
    );

    // Device sizes are in 512 byte sectors
    const unallocated =
      sizes.reduce((total, size) => total + size * 512, 0) -
      allocated.reduce((total, size) => total + size, 0);

    const dataTotal = await number(`${root}/allocation/data/total_bytes`);

    const dataUsed = await number(`${root}/allocation/data/bytes_used`);

    const result =
      dataTotal - dataUsed + Math.max(0, unallocated - unallocatedReserve);

    return Number.isFinite(result) ? Math.max(0, result) : undefined;
  } catch {
    return undefined;
  }
};
