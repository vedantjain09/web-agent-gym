#!/bin/bash -l
cd "$(dirname "$0")/.."
mkdir -p results .node-local; : > results/run.log
{
  need_node=1
  if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; then need_node=0; fi
  if [ $need_node -eq 1 ]; then
    arch=$(uname -m); [ "$arch" = "x86_64" ] && arch=x64
    v=v20.18.1; d=node-$v-darwin-$arch
    if [ ! -x .node-local/$d/bin/node ]; then
      echo "System node too old ($(node -v 2>/dev/null)); downloading portable $d"
      curl -fsSL https://nodejs.org/dist/$v/$d.tar.gz | tar -xz -C .node-local || echo "NODE DOWNLOAD FAILED"
    fi
    export PATH="$PWD/.node-local/$d/bin:$PATH"
  fi
  echo "using node $(node -v)"
  bash scripts/run-on-mac.sh
} 2>&1 | tee -a results/run.log
echo; echo "DONE. Log: results/run.log"; read -t 600 -p "Press Enter to close" _
