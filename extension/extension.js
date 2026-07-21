const vscode = require('vscode');
const cp = require('child_process');

let runtimeProcess;

function root() {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function channel() {
  return vscode.window.createOutputChannel('Nano Flow');
}

function execNano(args) {
  const cwd = root();
  const out = channel();
  if (!cwd) return vscode.window.showErrorMessage('Abra uma pasta primeiro.');
  out.show(true);
  out.appendLine(`$ nanoctl ${args.join(' ')}`);
  const child = cp.spawn('nanoctl', args, { cwd, shell: true });
  child.stdout.on('data', (data) => out.append(data.toString()));
  child.stderr.on('data', (data) => out.append(data.toString()));
  child.on('close', (code) => out.appendLine(`\nexit ${code}`));
}

function startRuntime() {
  const cwd = root();
  if (!cwd) return vscode.window.showErrorMessage('Abra uma pasta primeiro.');
  if (runtimeProcess) return vscode.window.showInformationMessage('Nano runtime já está ativo.');
  const out = channel();
  out.show(true);
  runtimeProcess = cp.spawn('nanoctl', ['runtime', 'start'], { cwd, shell: true });
  runtimeProcess.stdout.on('data', (data) => out.append(data.toString()));
  runtimeProcess.stderr.on('data', (data) => out.append(data.toString()));
  runtimeProcess.on('close', () => { runtimeProcess = undefined; });
  vscode.window.showInformationMessage('Nano runtime iniciado em http://127.0.0.1:7844 (token no output).');
}

function register(context, id, handler) {
  context.subscriptions.push(vscode.commands.registerCommand(id, handler));
}

function activate(context) {
  register(context, 'nano.init', () => execNano(['init', '--yes']));
  register(context, 'nano.doctor', () => execNano(['doctor']));
  register(context, 'nano.check', () => execNano(['check']));
  register(context, 'nano.receipt', () => execNano(['receipt']));
  register(context, 'nano.runtime', startRuntime);
  vscode.window.showInformationMessage('Nano Flow ativo.');
}

function deactivate() {
  if (runtimeProcess) runtimeProcess.kill();
}

module.exports = { activate, deactivate };
