# My Room - by Krunal Ghorpade aka Kratex

A three-floor, first-person media store for desktop, tablet and phone. The interface uses Helvetica Neue, with Helvetica and Arial fallbacks.

## Explore

- Use WASD to walk, drag or use the arrow keys to look, and hold Shift to run. B opens the collection, M opens the floor map and Esc pauses the walkthrough. L or a double-click in the room enables mouse look.
- Click or tap a physical stack to browse it. Use the arrows, tap a neighboring item, or swipe horizontally on a touch screen. Face-out books browse neighboring titles on their shelf. Retro games browse the selected stack of up to eight boxes from one console.
- Double-click or double-tap the selected item, choose More info, or press E to inspect it. Drag the enlarged model to rotate it through 360°. Its angle holds when released. Use Open case on a physical game to see its disc, cartridge, or UMD. Choose a disc on editions with multiple identified scans. Open a CD, cassette, DVD or Blu-ray to see the labeled medium inside. On an LP, choose Slide record out or drag Record position to pull it partway from its jacket. The inspector credits sourced artwork and identifies labels adapted from the album cover or film poster. Back to stack returns to the same selection.
- Series and anime box sets open in three steps. Open the box, choose a season and slide its case out with the button or position slider, then open the season case to inspect its discs. Use the tray selector to browse additional discs. A modeled season layout uses four episodes per disc when the retail count is unknown. The inspector credits season artwork, matched disc labels and poster adaptations.
- The floor map visits rooms on all three levels. Doors open as you approach. Both switchback flights and the elevator connect the floors. The lift arrives when approached. Step inside and press E or choose a destination on screen.

The entrance lobby on Level 1 opens straight into the TV lounge and has a separate door to a private projector theatre with movie and anime-film racks, and a TV room with separate regular and anime series shelves. Level 2 has a combined music and book library with a listening lounge, a retro gaming room with two playable arcade cabinets, and a modern gaming desk with PlayStation, Xbox and Nintendo consoles. Other game editions without a verified console disc are filed in the collectibles annex. Level 3 has a gallery with wall-mounted and suspended art, and a separately accessed private bedroom and writing desk.

Each screen draws randomly from titles on its own shelves with matched trailers. A per-room history in the visitor’s browser keeps played titles out of the current cycle. The player tries alternate sources when a stream or embed fails. The 4:3 CRT uses legacy cartridge titles. Digital posters change once a minute. Click or tap a poster or a playing screen and select View details to inspect its item. Trailer sound follows your distance from the screen. Use Mute TVs or V to silence it.

The music room starts on vinyl. Select a physical deck or its on-screen control to switch formats or turn it off. One audio player shuffles Spotify previews from albums stocked in the selected format. Room music continues while browsing stacks and item details. Leaving the room, pausing the walkthrough or hiding the browser tab pauses playback. The active track links to Spotify. A spinning LP and its sleeve, an open cassette case beside the boombox, or an open jewel case beside the mini hi-fi displays the active release.

## Catalog

The film, series and anime inventory comes from the supplied IMDb CSV. Each IMDb title ID appears once. A series goes on one shelf. Anime movies and anime series have separate shelves in their respective screening rooms. Box sets use a packaging estimate of four episodes per disc and four discs per inner case. Every set has a 135 × 190 mm cover. Additional discs and cases increase depth. The box also allows enough room for each removable season case and its trays. TV and anime series each use stacks of up to three box sets. Sets at least half as deep as their cover width stand upright in their own shelf slot. When an episode count is unavailable, the item uses a standard box without an inferred count.

The music catalog combines the previously imported Kratex Favs selection with the other supplied Spotify playlists. Each album retains its source playlists. Each album gets one case per eligible format, using Spotify's album release year. Vinyl covers releases through 1989. Cassettes cover 1980 through 2000 inclusive, and CDs cover 1985 onward. Source links are available from the collection. TheAudioDB enriches album details where available. Games also come from the IMDb CSV. Titles without a listed physical platform use a neutral game archive case. The book shelves use the owner’s Open Library list, with one physical copy per work and a link to the listed edition. Book dimensions use the edition’s measurements where available and estimates otherwise.

## Update data

- Run `python3 scripts/import_trailers.py` after updating IMDb titles to refresh title-matched trailer sources from Internet Archive, IMDb-keyed film metadata, and IGDB game records. An optional HTTPS `Trailer URL` column can supply a directly playable trailer for a specific IMDb ID.
- Run `python3 scripts/import_box_set_seasons.py` to refresh season listings and posters, and `python3 scripts/import_box_set_disc_art.py` to refresh reviewed pressing-specific disc art.
- Run `python3 scripts/import_launchbox.py` to refresh platform-matched game box art from the LaunchBox Games Database. Use `--metadata /path/to/Metadata.zip` to read a previously downloaded LaunchBox snapshot. The importer keeps each IMDb game ID and records the LaunchBox edition and image sources. The shelves and inspection view show the box scans available for that edition. Opening a physical game reveals the verified disc or cartridge art available on LaunchBox.
- Music label sources and photographed pressing details are recorded by album and format in `dist/music-medium-art.json`. Film disc labels are recorded by IMDb title and DVD or Blu-ray format in `dist/movie-medium-art.json`. Run `python3 scripts/import_movie_disc_art.py` to refresh the reviewed film labels.
- Run `python3 scripts/import_music_previews.py` to update Spotify preview availability.
- Run `python3 scripts/import_books.py` to refresh the Open Library list, edition details, and book covers.

- Run `python3 scripts/import_imdb.py path/to/watchlist.csv` with the IMDb title-list export. Series episode counts use matched TVmaze IDs or credited series metadata. The importer reuses local posters for existing IMDb IDs.
- `scripts/import_spotify.py` merges normalized Spotify album results into the snapshot. It reads Spotify album release dates, saves local cover thumbnails and retains each album's playlist memberships.
- Run `python3 scripts/build_shelf_atlas.py` after updating the catalog. The walkthrough batches static shelf geometry and uses small artwork tiles. The item carousel loads the larger covers as needed.

## Preview

Run `npm run dev` and open `http://localhost:4173/`. The preview serves local artwork and model edits when present and redirects missing media to the published R2 release. cPanel deploys `dist/` and uses its Apache redirects for artwork and models. Three.js is bundled locally.

Push to `main` to publish the site. Put new or edited artwork in `dist/art/` and exported models in `dist/models/`, then stage, commit, and push them normally. Install [Git LFS](https://git-lfs.com/) and run `git lfs install --local` once in each new checkout. The GitHub Actions **Publish Cuts** run shows both media verification and the live cPanel result.

The original release's 4,284 media files stay in R2. To edit one in a shallow checkout, download it from its existing URL on `https://cuts.kratex.in/` into the matching `dist/` path. To retire an original, add its dist-relative path to `deployment/removed-media.txt`. Removing a newly added file from Git removes it from the next release.

Git LFS transports changed binary files to GitHub. The publisher imports each distinct version into R2 once and verifies its SHA-256 digest. The cPanel cron job runs `scripts/cpanel_release.py sync` every minute. It switches the website after the matching R2 manifest is ready. cPanel’s **Deploy HEAD Commit** control uses the same publisher. The live commit is available at `/.well-known/cuts-release.json`.
