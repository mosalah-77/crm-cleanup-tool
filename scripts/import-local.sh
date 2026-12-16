#!/bin/sh
# Imports the built workflows into the local n8n container and publishes them.
set -e
cd "$(dirname "$0")/.."
D="docker --context orbstack"
node scripts/build-workflows.js --local
$D cp n8n/.build/all.json n8n:/tmp/crm-all.json
$D exec n8n n8n import:workflow --input=/tmp/crm-all.json | tail -1
for id in crmCleanup4Crsh crmCleanup3Rset crmCleanup2Run0 crmCleanup1Poll; do $D exec n8n n8n publish:workflow --id=$id | tail -1; done
# A running n8n doesn't always pick the schedule up again after an import, so restart it.
$D restart n8n
