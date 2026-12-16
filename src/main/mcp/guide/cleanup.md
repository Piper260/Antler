# Cleaning images

Two ways to take things out of a picture:

| | Healing | Repair |
| --- | --- | --- |
| Tools | `signature_find`, `signature_heal` | `cleanup_find_bubbles`, `cleanup_mark`, `cleanup_repair`, `cleanup_choose` |
| Good for | Signatures, watermarks, specks on plain or textured ground | Speech bubbles, text over artwork, larger areas |
| How | Copies texture from around the area | Flux Fill paints what should be there |
| Needs | Nothing | The user's ComfyUI server |
| Speed | A second | About a minute per try |

## Signatures

1. `signature_find {"dataset": "pngx", "image": "4512345.png"}` gives numbered finds with a box and a score. Most above 0.6 are real; below 0.4 often not. `signature_find` remembers only the latest image.
2. `signature_heal {"dataset": "pngx", "image": "4512345.png", "finds": [0]}`.
3. Look if you may (`image_view` shows the file, so save first or rely on the user), then `signature_heal_finish` with `save`, `undo` or `discard`. Or pass `"save": true` in step 2.
4. Take `signature` and `watermark` off the caption with `dataset_edit_tags`.

A different `seed` gives a different result. If healing smears, because the signature lies on detailed artwork, mark it for repair instead: `cleanup_mark` with the same `finds`.

For many images, go one by one: find, heal the sure ones with `save`, and collect the doubtful ones for the user.

## Speech bubbles and text

1. `cleanup_state {}` says whether the ComfyUI server is ready. If not, tell the user what it reports.
2. `cleanup_find_bubbles` marks bubbles on an image; `"loose_text": true` adds sound effects and captions. `cleanup_mark` adds boxes of your own. Marks add up; `"clear": true` starts over.
3. `cleanup_repair {"dataset": "pngx", "images": ["4512345.png"], "tries": 3}` makes tries. The image is still untouched.
4. `cleanup_choose` with `keep` 1 to 3, or without it to discard them. The tries differ a lot and some are bad. If you can't look at them, let the user choose in Antler's Image Cleanup tool, where they wait.

Keeping a try also takes tags such as "speech bubble" and "dialogue" off the caption.

Large bubbles over faces or hands seldom come out well; cropping (`image_crop`) or leaving the image out may be better.
