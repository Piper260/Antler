# Checking datasets

`dataset_check` goes through every dataset in every library and changes nothing. It is a job; a large collection takes minutes, longer with `min_side`, since every image's size is read.

| Kind | Meaning | What `dataset_fix` does |
| --- | --- | --- |
| `missing-caption` | An image without a caption file | Hydra writes tags |
| `empty-caption` | The caption file is empty | Hydra writes tags |
| `duplicate-tags` | A tag is in a caption twice | Removes the repeat |
| `orphan-caption` | A caption whose image is gone | Moves it to `bak/orphan-captions` |
| `duplicate` | The same file twice in one dataset | Moves the extra copy to `bak/duplicates` |
| `low-res` | The shorter side is below `min_side` | Moves it to `bak/low-res` |
| `video` | A video among the images | Moves it to `bak/videos` |
| `temp` | An unfinished download | Moves it to `bak/temp` |
| `cross-duplicate` | The same image in more than one dataset | Nothing: often it is right (an artist's picture of a character) |

## In order

1. `dataset_check {"min_side": 768}`, then wait for the job.
2. Tell the user what it found, by dataset.
3. `dataset_check_files {"kind": "low-res", "dataset": "pngx"}` for the files behind a number.
4. `dataset_fix {"dataset": "pngx", "kind": "duplicate-tags", "all": true}`.
5. Check again if you need new numbers: `all` uses the latest check, and files changed since are not in it.

`duplicate-tags`, `temp`, `orphan-caption` and `duplicate` are safe to fix without much thought. For the rest think first: `low-res` images can be upscaled instead of moved (`image_upscale` with `below_side`), and captions Hydra writes deserve a look.

`dataset_fix` can also move or caption files you name yourself, without a check.

Only exact copies count as duplicates. The same picture in another size or format is not found.
