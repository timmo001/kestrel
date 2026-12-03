Picture zoom and steering now use Groundwork 0.55.0's shared zoom and steer helpers, with the same behaviour on Live and Recordings.

## Web app

- Zooming a camera's picture (25% steps to 800%, Fill, Ctrl and the wheel, trackpad pinch, dragging a zoomed picture) now comes from Groundwork's `zoomPicture`. A two-finger pinch on a touch screen zooms the picture too.
- Dragging to steer a camera in Move mode, the speed curve and the held arrow keys now come from Groundwork's `steerDrag`. A held drag still tells the camera again every half second, so it keeps turning until it's let go.
- Updated the Groundwork packages to 0.55.0.
