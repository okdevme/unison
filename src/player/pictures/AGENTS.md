# Showing pictures

- The player shows the frames with `RawPicture` (`src/player/pictures/picture.ts`) and its worker (`raw-worker.ts`),
  which gets the relay's port itself: each frame is uploaded to WebGL textures before it is due (one set of planes per
  frame waiting, so showing one is only a draw), converted on the GPU and paced by the shared `Painter`
  (`src/player/pictures/worker/painter.ts`) in the worker's own animation frames. Nothing is read back. All pictures of
  a page share the worker (`showInWorker`).
- Tiles are placed on whole device pixels with even sides (`box` in `LayoutCanvas.vue` and `VideoTile.vue`), and the
  view a tile reports is that size: a picture sent at that size shows pixel for pixel. Placed between pixels or a
  pixel off, the browser scales it once more, which blurs it in wide bands.
