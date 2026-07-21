export function renderCi(provider) {
  if (provider === 'github-actions') return githubActions();
  if (provider === 'gitlab-ci') return gitlabCi();
  if (provider === 'bitbucket-pipelines') return bitbucket();
  return localCi();
}

function githubActions() {
  return { path: '.github/workflows/nano-ci.yml', content: `name: Nano CI\non: [push, pull_request]\njobs:\n  nano:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n      - run: npm install -g . || true\n      - run: node ./bin/nanoctl.js check --skip-project-commands || nanoctl check\n      - run: node ./bin/nanoctl.js receipt --skip-project-commands || nanoctl receipt\n` };
}

function gitlabCi() {
  return { path: '.gitlab-ci.yml', content: `stages:\n  - validate\nnano_check:\n  stage: validate\n  image: node:22\n  script:\n    - npm install -g . || true\n    - node ./bin/nanoctl.js check --skip-project-commands || nanoctl check\n    - node ./bin/nanoctl.js receipt --skip-project-commands || nanoctl receipt\n  artifacts:\n    when: always\n    paths:\n      - .nano/receipts/\n` };
}

function bitbucket() {
  return { path: 'bitbucket-pipelines.yml', content: `image: node:22\npipelines:\n  pull-requests:\n    '**':\n      - step:\n          name: Nano Check\n          script:\n            - npm install -g . || true\n            - node ./bin/nanoctl.js check --skip-project-commands || nanoctl check\n            - node ./bin/nanoctl.js receipt --skip-project-commands || nanoctl receipt\n          artifacts:\n            - .nano/receipts/**\n` };
}

function localCi() {
  return { path: '.nano/ci/local-check.sh', content: '#!/usr/bin/env bash\nset -euo pipefail\nnanoctl check\nnanoctl receipt\n' };
}
