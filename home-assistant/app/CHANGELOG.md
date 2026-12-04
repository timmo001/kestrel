Stops the cars parked across the road being reported as vehicles arriving.

## Detection

- Something counts as arriving or leaving only once it has moved a quarter of its own size, and never less than 3% of the picture. Small, distant boxes shift by a few pixels as parked cars hide each other or someone walks past, and that used to be enough.
- Growing or shrinking only counts when the box moves too, so a parked car coming out from behind another isn't a new arrival.
- Each camera remembers where things sat still. A parked car the model loses for a moment, or sees again the next time the camera looks, is measured from where it was, rather than starting afresh.
