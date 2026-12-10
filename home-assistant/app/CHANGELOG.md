Fewer false vehicles at night, and a guard against the detector running away with memory.

## Detection

- A vehicle has to move further before it counts as arriving or leaving: nearly half of its box outside where it was first seen, up from a quarter. At night, rain on the infrared picture jittered a parked car's box up to 0.24 of the way out, and a small, distant one's to 0.37, setting it off. Tried on the front door's recordings: two rainy night clips gave no vehicles, and a car driving off the drive still came through.

## Fixes

- The detector stops itself once it uses more than 3 GB, counting what's swapped out, and the server starts it afresh. After OpenVINO's GPU plugin crashed it once, it grew until the system killed the whole server, recording and all.
