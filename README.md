# weblinux

Browser terminal. No server needed, it's plain static files.

## Host on GitHub Pages
1. Upload everything in this folder to the root of the repo (index.html must be at the top level).
2. Repo Settings > Pages > Deploy from a branch > `main` / root.
3. Open the Pages link GitHub gives you.

Type `login` to create an account, then `help`, `run iso`, or `bootcustginux` (Esc exits it).

## ISO note
GitHub rejects files over 100 MB, so a full Linux Mint ISO can't be committed.
`run iso` > "Browse local .iso file..." works from anywhere.
The `iso/linuxmint-cinnamon.iso` entry only works if that file is actually served next to the site.
If it isn't found, it prints: `there was an error running linux mint please try again later`
