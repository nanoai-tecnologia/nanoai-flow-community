#!/usr/bin/env bash
set -euo pipefail
node ./bin/nanoctl.js doctor
node ./bin/nanoctl.js check --skip-project-commands
