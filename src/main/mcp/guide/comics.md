# Comic pages

A whole page trains badly: too much in one picture. Antler cuts pages into panels, each with the tags that fit it.

1. `comic_detect {"dataset": "pngx", "page": "4512345.png"}` finds the panels and saves them. Pass `"right_to_left": true` for manga. If the page was done before, you get the saved panels, which the user may have corrected; `redo` replaces them.
2. Check the answer. `needs_review: true`, one panel as large as the page, or boxes that overlap a lot mean it went wrong. Try `"method": "gutters"`, or save your own boxes with `comic_set_panels`.
3. Optional: `comic_panel_tags` shows which tags each panel would get. The page's caption is divided by what the tagger sees in each panel; `unverified` tags are ones it couldn't place.
4. `comic_export` starts a job that saves the panels to a `panels` folder beside the page, with captions. `unsure_tags` in its result lists tags worth a look.

Panels are named `<page>_p01` and so on. Exporting twice keeps the images already there and only adds missing ones. After `comic_set_panels` the new boxes get new names, so take the old panel images out first (`dataset_remove_files`).

A `panels` folder inside a dataset is part of it: after exporting, the page and its panels are both in the training set. Usually the page should go: `dataset_remove_files` with the page.

## Cleaning panels

To clean a page's bubbles, work on the exported panels (`cleanup`), which is better than on the whole page. `comic_apply_panels` then puts the cleaned panels back into the page.
