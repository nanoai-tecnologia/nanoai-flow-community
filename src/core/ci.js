import { readFileSync } from 'node:fs';

// CI templates are engine code; the file they generate in a project belongs to
// its humans (ci_config is control plane, planes.js). Every template installs
// the published engine and runs the project's full check, then the receipt.
// Full history: the task diff (tier, tamper) is taken against the base branch.

// Pinned to the engine that rendered the template: a pipeline never floats to
// an engine version nobody reviewed.
const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const INSTALL = `npm install -g @nanoai-tecnologia/nano-flow@${VERSION}`;
const STEPS = [INSTALL, 'nanoctl check', 'nanoctl receipt'];
const DEPS_NOTE = '# Instale as dependências do projeto antes do check, se os comandos do catálogo precisarem.';
const lines = (indent) => STEPS.map((step) => `${indent}- ${step}`).join('\n');

const TEMPLATES = {
  'github-actions': () => ({ path: '.github/workflows/nano-ci.yml', content: `name: Nano CI
on: [push, pull_request]
jobs:
  nano:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      ${DEPS_NOTE}
${STEPS.map((step) => `      - run: ${step}`).join('\n')}
` }),
  'gitlab-ci': () => ({ path: '.gitlab-ci.yml', content: `stages:
  - validate
nano_check:
  stage: validate
  image: node:22
  variables:
    GIT_DEPTH: "0"
  ${DEPS_NOTE}
  script:
${lines('    ')}
  artifacts:
    when: always
    paths:
      - .nano/receipts/
` }),
  'bitbucket-pipelines': () => ({ path: 'bitbucket-pipelines.yml', content: `image: node:22
clone:
  depth: full
definitions:
  steps:
    - step: &nano
        name: Nano Check
        ${DEPS_NOTE}
        script:
${lines('          ')}
        artifacts:
          - .nano/receipts/**
pipelines:
  default:
    - step: *nano
  pull-requests:
    '**':
      - step: *nano
` }),
  'azure-pipelines': () => ({ path: 'azure-pipelines.yml', content: `trigger:
  - '*'
pr:
  - '*'
pool:
  vmImage: ubuntu-latest
steps:
  - checkout: self
    fetchDepth: 0
  - task: NodeTool@0
    inputs:
      versionSpec: '22.x'
  ${DEPS_NOTE}
${STEPS.map((step) => `  - script: ${step}\n    displayName: ${step}`).join('\n')}
` })
};

function localCi() {
  return { path: '.nano/ci/local-check.sh', content: '#!/usr/bin/env bash\nset -euo pipefail\nnanoctl check\nnanoctl receipt\n' };
}

export function renderCi(provider) {
  return TEMPLATES[provider]?.() ?? localCi();
}
