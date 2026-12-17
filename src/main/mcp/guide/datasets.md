# Datasets

## Layout

A library is a folder that holds datasets; the user may have several (`antler_status` lists them). A dataset is one folder in a library, for one artist or one character:

```
F:\Datasets\                     a library
  artists_pngx\                  a dataset: the artist pngx
    4512345.png                  an image, named after its post
    4512345.txt                  its caption: tags, separated by commas
    4512345.caption              a written description, if one was made
    sketch\                      an optional category, with images of its own
      4519999.jpg
      4519999.txt
    bak\                         originals and removed files; every tool skips it
  characters_nick wilde\         a dataset: the character Nick Wilde
```

- The start of the folder's name says what it is: `artists_` or `characters_`. The rest is the name in lower case with spaces, without punctuation.
- An image and its caption share a name and a folder. Rename neither on its own.
- Image names come from the site: a plain number is an e621 post, `ib123` Inkbunny, `pc_patreon_1_2` Pawchive, `bs3lbx2k` Bluesky, `x123` X.

## Naming a dataset in a call

Any of these work: `"pngx"`, `"artists_pngx"`, or the full path. When an artist and a character share a name, the plain name is refused; use the folder name.

Image names are relative to the dataset: `"4512345.png"`, `"sketch\\4519999.jpg"`. Give them together with `dataset`. Full paths work as well, without `dataset`.

Tools that take several images want one of:
- `dataset` and `images`: those images
- `dataset` and `all: true`: every image in it
- `images` as full paths

`dataset_files` gives names in this form, so its answers can go straight into the next call.

## A new dataset

There is nothing to create. `posts_download` with a `name` that has no dataset yet makes one in the default library. If the dataset exists in any library, downloads go there.

## Backups

| Change | Where the old version goes |
| --- | --- |
| Caption edited | `bak\<name>.txt` beside it. Only the version before the latest change |
| Image upscaled or resized | `bak\<name>` beside it, with a number added when there is one already |
| Image cropped, healed or repaired | `bak\cleanup\<name>` beside it. The first original is kept |
| Caption replaced by a written one | `bak\captions\<name>.txt`. The first original is kept |
| Files taken out by a fix | `bak\<reason>\` in the dataset, with their captions |
| `dataset_remove_files` | `bak\removed\` in the dataset, with their captions |

To undo something, the user moves the file back; no tool does it. Since captions go back only one step, two edits lose the first version. Work out the whole change, preview it, and apply it once.
