# Scripts

This folder contains container lifecycle scripts:

- `start.sh` and `stop.sh` for macOS and Linux
- `start.ps1` and `stop.ps1` for Windows PowerShell

The scripts build the image named `pm-mvp`, run it on port 8000, mount the repository's `data/` folder for persistent SQLite storage, and remove the existing container before starting a replacement.