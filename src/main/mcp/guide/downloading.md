# Downloading

## From a search to a dataset

1. `search_posts {"name": "pngx", "limit": 100}`. Posts the dataset already has are marked `"downloaded": true`.
2. Choose ids. Judge by `rating`, `score`, `size`, `type`, `characters` and `tag_count`; `post_details` has all the tags when that isn't enough.
3. `posts_download {"ids": ["4512345", "4512346"], "name": "pngx"}`. It returns a `job_id`.
4. `job_status {"job_id": "job-1", "wait_seconds": 45}` until it is done. Read `failed`.

`name` is the dataset, so use the artist's or character's name, not the search. For a character add `"type": "character"`: without it, the posts go into an artist dataset.

Each post becomes an image and a caption of its character, copyright, species and general tags, in alphabetical order, with spaces instead of underscores. Artist names are not in it: if the user wants a trigger word, add it afterwards with `dataset_edit_tags`.

## What to choose

For a style (an artist): 30 to 100 varied, finished images beat 500 mixed ones. Leave out sketches, comics, animations and collaborations (more than one entry in `artists`).

For a character: solo images (`"tags": ["solo"]`), different poses, views and outfits, by different artists.

For both, prefer a shorter side of 1024 pixels or more. `webm`, `mp4`, `swf` and `gif` don't belong in an image set; `video_extract_frames` can take stills from the first two and from gifs.

Categories such as `"category": "sketch"` sort posts into a subfolder of the dataset.

## Downloading again

Posts the dataset has are skipped. `"skip_existing": false` fetches them again. `"tags_only": true` rewrites only the captions from the site's current tags; that throws away edits made to them since (the last version is in `bak`), so ask first.

## Larger copies from Pawchive

Artists often post a smaller version on e621 and the full size to supporters.

1. `pawchive_creator {"artist": "pngx"}`. If `link` is empty, choose from `creators`. If that is empty too, artists often go by another name there: try `search` with their X handle (`x_accounts`) or a name from a post's sources. When the name isn't clearly the same person, ask the user. Save it: `{"artist": "pngx", "service": "patreon", "creator_id": "123"}`.
2. `pawchive_find_larger {"artist": "pngx"}` starts a job. It compares pictures by look, not by name, and takes a few minutes.
3. The result:
   - `larger`: the same picture, at least noticeably bigger. The next `posts_download` of those ids takes the larger file by itself, and replaces the smaller one if it is there (the old one goes to `bak`).
   - `unsure`: close, but not certain. Look at both with `image_view` or show the user the two preview links, then `pawchive_answer`. Don't guess: answers are remembered and tune later matches.
   - `only_on_pawchive`: work that isn't on e621. Download by id like any post; it comes without useful tags.

Larger copies are remembered until Antler closes. After that, compare again before downloading.
