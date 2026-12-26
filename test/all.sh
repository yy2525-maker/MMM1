#!/bin/sh
# 全部測一次：sh test/all.sh。需要 node 和 playwright，截圖放在 /tmp/jz-shots
cd "$(dirname "$0")" || exit 1
for t in logic logic2 remind feat cal scan split near run run2 sync pwa push notify; do
  if out=$(node $t.js 2>&1) && ! echo "$out" | grep -q 'errors: \[.*[^]]$\|errors: \[[^]]'; then echo "ok   $t"; else echo "FAIL $t"; echo "$out" | tail -15; bad=1; fi
done
exit ${bad:-0}
