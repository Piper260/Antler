# The sites

| | e621 / e926 | Inkbunny | Pawchive | Bluesky | X |
| --- | --- | --- | --- | --- | --- |
| Artist search | by tag | by user name | by creator name | by account | by account |
| Character search | by tag | by keyword | text in titles | text of posts | text of posts |
| Tags | rich, by category | free keywords | few | hashtags | hashtags |
| `rating` filter | yes | yes | no | roughly | roughly |
| `min_score` means | score | favourites | nothing | likes | likes |
| Page size | `limit`, up to 320 | fixed | 50 posts, each image its own result | about 100 posts, each image its own result | one page, growing |
| Account | optional | optional | none | none | needed |

Use e621 first for training data: its tags are checked by people and become good captions. The other sites fill gaps.

## Names

Every site needs the exact name. `find_names` completes a partial one. e621 names are lower case with underscores (`dark_natasha`); you may write spaces, Antler converts them. Some e621 artists have a suffix: `pngx` finds nothing if the tag is `pngx_(artist)`. An empty result usually means a wrong name, not an artist without work.

## e621 and e926

The same site; e926 shows only safe posts. Without an account some posts come without a file and can't be downloaded; they are marked `downloadable: false`.

`search_posts` finds an artist or character and takes extra `tags`. `e621_search` takes a whole search in e621's syntax:

| Write | Finds |
| --- | --- |
| `pngx solo` | posts with both tags |
| `pngx -comic` | without a tag |
| `pngx ~fox ~wolf` | with either tag |
| `rating:s` | safe (`q` questionable, `e` explicit) |
| `score:>=100`, `favcount:>50` | by votes |
| `width:>=1024 height:>=1024` | by size |
| `type:png`, `-type:webm` | by format |
| `date:>=2025-01-01` | by date |
| `order:score`, `order:random` | another order |
| `id:<4500000` | older than a post; the way to page on |
| `fox*` | tags that start so |

At most 40 tags. To page through `e621_search`, repeat it with `id:<N`, N being the lowest id so far. `search_posts` has `page` instead.

Tags to leave out for most training sets: `-comic -animated -sketch -text` and, for a single subject, `solo`.

## Inkbunny

Without an account only General-rated work shows. Keywords are whatever the uploader typed, so expect captions that need work. `sort: "score"` and `"favcount"` both order by favourites.

## Pawchive

An archive of artists' paid posts (Patreon, Fanbox and others), often with larger files than e621. Its names differ from e621's. Use `pawchive_creator` to look up and save which creator an artist is. Posts are rarely tagged: run `dataset_fix` with `missing-caption` or `empty-caption`, or check with `image_check_tags`, after downloading. Extra `tags` search titles and need 3 letters or more.

Its main use is `pawchive_find_larger`; see `downloading`.

## Bluesky

No account needed. `name` is a handle (`name.bsky.social`, or the artist's own domain), a `bsky.app/profile/...` link, or an e621 artist name: Antler then uses the Bluesky account their e621 page links to, and saves it. It never guesses at a stranger: when e621 has the artist but lists no Bluesky account, give the handle. When the page links more than one, pick with `bluesky_accounts`. `find_names` with `site: "bluesky"` completes handles. The result's `account` says which account a name led to.

An artist search lists the account's own posts with pictures or video, newest first; reposts are left out. With `tags` it becomes a text search of that account's posts instead. A character search is a text search of all of Bluesky, so expect unrelated posts: check them before downloading. Without an account Bluesky gives text searches one page only: the newest 100 posts (`sort: "score"` gives the top 100 instead), of which only those with pictures are listed.

Files are the originals the artist uploaded, not the smaller copies Bluesky's site shows. Ratings come from the labels the artist or Bluesky's moderators set: `e` porn, `q` sexual or nudity, and a post with no label is unrated, not safe, so `rating: "s"` finds the unlabelled ones. As on X, posts have hashtags at most, so captions need `dataset_fix` or `image_check_tags` afterwards.

## X

The user has to be signed in to X in Antler. `name` is an `@handle`, a link to a profile, or an e621 artist name: Antler uses the account saved with `x_accounts`, or the one their e621 page links to. Antler reads the profile in the background by scrolling it, slowly: the first call returns what is known, `still_reading` says more is coming, and `x_results` gives the rest. Profiles read before are kept, so a second time is fast. Only one profile is read at a time; a new X search ends the one before.

X posts have hashtags at most, so their captions need `dataset_fix` or `image_check_tags` afterwards.

## Manners

Antler spaces out its requests as the sites ask. A search that fails with "rate limited" needs a minute's wait, not a retry at once.
