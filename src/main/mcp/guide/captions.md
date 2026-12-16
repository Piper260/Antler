# Tags and captions

A caption is the `.txt` beside an image. Antler writes tags: lower case, spaces instead of underscores, separated by commas. Order matters a little: many trainers give the first tag a special role.

## Reading

- `dataset_tag_stats {"dataset": "pngx"}` first. It shows how often each tag is used, spellings that look like the same tag (`look_alike`), and the tag most captions start with, if there is one (`starts_most_captions`: usually the trigger word).
- `dataset_files {"dataset": "pngx", "limit": 50}` reads the captions. Filter with `has_tags`, `lacks_tags` or `uncaptioned`. `"include_tags": false` keeps a long list short.

`dataset_export_tags` writes every tag of a dataset to one csv, json or txt file, for the user to keep or open elsewhere. It also serves as a copy before a large edit.

## Changing many at once

`dataset_edit_tags` removes, replaces and adds, in that order, on every image that passes the filters:

```json
{
  "dataset": "pngx",
  "remove": ["hi res", "absurd res"],
  "replace": [{"from": "grey background", "to": "gray background"}],
  "add": ["pngx style"],
  "add_at": "start",
  "apply": false
}
```

Without `apply: true` it only says how many captions would change, with five examples. Check them, then send the same call with `"apply": true`. Tags compare without regard to case and underscores, and repeats are dropped. Images without a caption are left alone, so caption those first (see below).

Put everything into one call: only the version before the latest change is kept in `bak`.

## Changing single captions

`dataset_set_tags` takes the complete new list for each image and replaces what was there. Read the current tags first and send back all you want to keep.

## Are the tags right?

You normally can't see the images. The Hydra tagger can: `image_check_tags {"dataset": "pngx", "image": "4512345.png"}` gives

- `scores`: how sure Hydra is of each tag in the caption, 0 to 1. `null`: Hydra doesn't know that tag, which says nothing about it (trigger words, rare characters).
- `doubtful`: tags Hydra sees little of. Often wrong, sometimes just small or hidden in the picture.
- `suggestions`: tags it would add, with scores. Above 0.8 is usually right.

Take Hydra as a second opinion. e621's tags were checked by people; trust them over a middling score, and don't strip tags across a dataset on scores alone.

`image_locate_tag` gives the part of the picture behind a tag, for a crop or a cleanup.

## Images without captions

`dataset_check`, then `dataset_fix` with kind `missing-caption` or `empty-caption`. Hydra writes tags it is at least `threshold` sure of, puts the dataset's trigger word first when there is one, and stops at about the length the other captions have.

## Written descriptions

`caption_images` has a vision model in Ollama write sentences, guided by the tags. Newer models (Flux and others) train better with them.

1. `caption_models`: choose one. Larger ones are slower and better.
2. Try it on two or three images with `"preview": true` and show the user.
3. Run it with the `mode` the user's trainer wants:
   - `sidecar` (default): a `.caption` file; the tags stay as they are
   - `hybrid`: sentences, then the tags, in the `.txt`
   - `replace`: only the sentences, in the `.txt`

After `hybrid` or `replace`, the tag tools see the sentences as tags, split at commas. Finish editing tags first.

## Tags worth cleaning out

For a style set, people often remove what describes the file and not the picture (`hi res`, `signature`, `url`, `dialogue`) and things that are on every image. For a character set, remove the traits that make up the character (its eye colour, markings) so they become part of the trigger word. Both are the user's choice; suggest, then ask.
