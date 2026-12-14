A fix for servers whose recordings folder is on btrfs, which could run the disk out of room for metadata even with free space showing.

## Recordings

- On btrfs, clearing out recordings now also keeps 8 GiB of the disk unallocated, read from `/sys/fs/btrfs`, on top of the 5% free floor. Statfs counts room inside chunks already given to data, so a disk kept 95% full could have every chunk allocated, leaving metadata unable to grow and writes failing with no space left. The usage report's `allowed` reflects the new limit. Other filesystems, or a btrfs that can't be read, behave as before.

## Updates

- Updated Groundwork to 0.65.5.
