# Working on images

Every tool here that changes an image keeps the original in a `bak` folder beside it, and works on png, jpg and webp.

## Upscaling

`image_upscale {"dataset": "pngx", "images": ["4512345.png"]}` replaces the image with one 4 times larger. Options: `scale` 2 to 4, `model` (ids in `antler_status`), and `below_side` to take only small images:

```json
{"dataset": "pngx", "all": true, "below_side": 1024, "scale": 2}
```

- Try one image first, and `image_compare_upscalers` when the user wants to choose a model. That writes one new file per model beside the image: take them out of the dataset afterwards with `dataset_remove_files`.
- Upscaling does not add real detail, and upscaling a result again makes it worse. Don't repeat a job without checking which images it already did.
- Look for a larger original first (`pawchive_find_larger`): that beats upscaling.
- It uses the GPU. `antler_status` shows its load; leave it alone while the user trains or plays.

## Resizing

`image_resize` shrinks images whose longest side is over `max_side` (2048 unless you say otherwise) and leaves the rest alone. Trainers resize on their own, so this only saves space and time.

## Cropping

`image_crop {"dataset": "pngx", "image": "4512345.png", "box": {"x": 0, "y": 0, "w": 1200, "h": 1500}}`. Pixels count from the top left corner of the image as shown. Sizes are in `dataset_files`. To find the box, use `image_locate_tag` for a subject, or `image_view` if it is allowed. Check the caption afterwards: what was cut away may still be in the tags.

## Looking at pictures

`image_view` sends the picture itself, scaled down. It is off until the user allows it in Settings > AI access, because the art may be explicit and each picture costs tokens. If it is off, work with tags, `image_check_tags` and `image_locate_tag`, and ask the user to judge what needs eyes.

When it is on, use it sparingly: to settle unsure pairs, check crops and repairs, or look at a handful of examples. `region` zooms into a part; `post_id` shows a search result before downloading it.

## Sorting generated images

For folders of images made with ComfyUI, A1111 or similar, which store how they were made:

1. `organizer_scan {"folder": "F:\\Output"}`: `by_first_artist` counts what was found; `files` has artists, LoRAs and the checkpoint for each.
2. `organizer_sort` with a `name` for each file and an `output` folder. It copies unless you pass `"mode": "move"`. Files land in `<output>\<group>\<name>\`, the group being the name without version numbers.

The folder must be one Antler shares: a library, or one the user added in Settings > AI access.

## Frames from video

1. `video_list {"dataset": "pngx"}`.
2. `video_extract_frames {"dataset": "pngx", "video": "4512345.webm", "preview": true}` says how many frames it would keep, and when.
3. The same call without `preview` saves them to `4512345_frames` beside the video.

Raise `min_difference` (percent) when too many similar frames come out, lower it when moments are missed. Frames inside a dataset's folder count as its images, so caption them (`dataset_fix`, `missing-caption`).
