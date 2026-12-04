Fixes the picture zoom on Live and Recordings.

## Fixes

- Zooming a camera's picture did nothing anywhere: the wheel, a pinch, a drag and the zoom buttons. Each tile's zoom failed as it was set up, because it asked for the tile's size before the tile was ready to answer, so no camera could be picked or zoomed, and the page logged an error on every resize.
