On Android, moving a camera, unpausing Live and changing quality no longer make the cameras flash black.

### Highlights

- **Fixed:** Cameras no longer flash black when pressing Move or Done
- **Fixed:** Cameras keep their picture when unpausing or changing quality

### Move without the flash

On Android, pressing **Move** or **Done** could show the cameras black for a moment as they changed places. They now glide to their new places instead.

### The last picture stays until the new one is ready

A camera now keeps its last picture until its new video is really showing. Before, the picture went as soon as the video started to play, which on Android is a moment before there's anything to see, so unpausing and changing quality flashed black too.

Live can still flash black on Android when you open a page or change its layout in other ways. That's being worked on in timmo001/kestrel#33.
