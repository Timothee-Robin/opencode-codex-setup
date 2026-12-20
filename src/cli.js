'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const { resolveCodexHome, codexConfigPath } = require('./paths');
const { resolveLang, createTranslator } = require('./i18n');
const { UI, maskKey } = require('./ui');
const { detectCodex, installCodex } = require('./codex-install');
const { getPersistedApiKey, setPersistedApiKey } = require('./env-store');
const { fetchCodexModels, DEFAULT_CATALOG_URL, DEFAULT_INFERENCE_BASE_URL } = require('./opencode-api');
const { patchCodexConfig, readConfiguredModel } = require('./codex-config');
const { checkWindowsSandbox } = require('./windows-sandbox');

function parseArgs(argv) {
  const args = {};
  const valueOptions = new Map([
    ['--codex-home', 'codexHome'],
    ['--api-key', 'apiKey'],
    ['--model', 'model'],
    ['--lang', 'lang'],
    ['--catalog-url', 'catalogUrl'],
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
      continue;
    }
    if (arg === '--version' || arg === '-v') {
      args.version = true;
      continue;
    }
    if (valueOptions.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`Missing value for ${arg}`);
      args[valueOptions.get(arg)] = value;
      i += 1;
      continue;
    }
    if (arg.startsWith('--') && arg.includes('=')) {
      const index = arg.indexOf('=');
      const key = arg.slice(0, index);
      const value = arg.slice(index + 1);
      if (!valueOptions.has(key)) throw new Error(`Unknown option: ${key}`);
      args[valueOptions.get(key)] = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function promptApiKey(ui, t) {
  while (true) {
    const answer = (await ui.askSecret(t('askKeyPrompt'))).trim();
    if (!answer) {
      ui.warn(t('keyEmpty'));
      continue;
    }
    if (!/^oc_sk_/.test(answer)) {
      ui.warn(t('keyBadFormat'));
      continue;
    }
    return answer;
  }
}

async function maybeOfferCodexInstall(ui, t) {
  ui.info(t('checkingCodex'));
  const before = detectCodex();
  if (before.cli.installed) {
    ui.success(t('codexCliFound', { version: before.cli.version || '?', path: before.cli.path }));
  }
  if (before.gui.installed) {
    ui.success(t('codexGuiFound', { path: before.gui.evidence || '' }));
  }
  if (before.cli.installed || before.gui.installed) return;

  ui.warn(t('codexMissing'));
  ui.info(`  1) ${t('installChoiceGui')}`);
  ui.info(`  2) ${t('installChoiceCli')}`);
  ui.info(`  3) ${t('installChoiceSkip')}`);

  let choice = null;
  while (!choice) {
    const answer = (await ui.ask(t('choicePrompt'))).trim().toLowerCase();
    if (['1', 'gui', 'desktop'].includes(answer)) choice = 'gui';
    else if (['2', 'cli'].includes(answer)) choice = 'cli';
    else if (['3', 'skip'].includes(answer)) choice = 'skip';
    else ui.warn(t('invalidChoice'));
  }

  if (choice === 'skip') {
    ui.info(t('installSkipped'));
    return;
  }

  ui.info(choice === 'gui' ? t('installingGui') : t('installingCli'));
  const result = await installCodex(choice, {
    log: (message) => ui.info(message),
    t,
  });
  if (!result.success) {
    ui.warn(t('installFailed'));
    if (result.error) ui.info(`  ${result.error}`);
    ui.info(choice === 'cli' ? t('cliManualHint') : t('guiManualHint'));
    if (choice === 'cli') {
      const after = detectCodex();
      if (after.cli.installed) {
        ui.success(t('codexCliFound', { version: after.cli.version || '?', path: after.cli.path }));
      }
    }
    return;
  }

  if (choice === 'cli') {
    const after = detectCodex();
    const cli = after.cli.installed ? after.cli : null;
    ui.success(t('installSuccessCli', { path: cli ? cli.path : result.method || 'npm' }));
  } else {
    ui.success(t('installSuccessGui'));
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  const lang = resolveLang(args.lang);
  const t = createTranslator(lang);

  if (args.help) {
    process.stdout.write(`${t('helpText')}\n`);
    return;
  }
  if (args.version) {
    process.stdout.write(`${pkg.version}\n`);
    return;
  }

  const ui = new UI(t);
  try {
    ui.title(t('appTitle'));
    ui.info(t('appSubtitle'));

    await maybeOfferCodexInstall(ui, t);

    const codexHome = resolveCodexHome(args.codexHome);
    const configPath = codexConfigPath(codexHome);
    ui.info(t('configPathLabel', { path: configPath }));

    const persistedKey = getPersistedApiKey();
    const envKey = process.env.OPENCODE_API_KEY && process.env.OPENCODE_API_KEY.trim() ? process.env.OPENCODE_API_KEY.trim() : null;
    const existingKey = args.apiKey ? null : persistedKey || envKey;

    let apiKey;
    if (args.apiKey) {
      apiKey = args.apiKey.trim();
      if (!apiKey) throw new Error('Empty --api-key');
    } else if (existingKey) {
      ui.info(t('existingKeyLabel', { masked: maskKey(existingKey) }));
      const change = await ui.askYesNo(t('askChangeKey'), false);
      apiKey = change ? await promptApiKey(ui, t) : existingKey;
    } else {
      apiKey = await promptApiKey(ui, t);
    }

    const catalogUrl = args.catalogUrl || process.env.OPENCODE_CATALOG_URL || DEFAULT_CATALOG_URL;
    const baseUrl = process.env.OPENCODE_INFERENCE_BASE_URL || DEFAULT_INFERENCE_BASE_URL;

    let models;
    while (true) {
      ui.info(t('validatingKey'));
      try {
        models = await fetchCodexModels(apiKey, { catalogUrl });
        ui.success(t('modelsFound', { count: models.length }));
        break;
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        if (existingKey && apiKey === existingKey) ui.warn(t('keyExistingInvalid', { message }));
        else ui.warn(t('validationError', { message }));
        if (args.apiKey) throw err;
        apiKey = await promptApiKey(ui, t);
      }
    }

    let model = args.model;
    if (!model) {
      const configured = readConfiguredModel(configPath);
      if (configured && models.some((item) => item.slug === configured)) model = configured;
      else model = models[0].slug;
    } else if (!models.some((item) => item.slug === model)) {
      ui.warn(t('warnModelNotInCatalog', { model }));
    }

    try {
      const saved = setPersistedApiKey(apiKey);
      process.env.OPENCODE_API_KEY = apiKey;
      ui.success(t('keySaved', { name: saved.name }));
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      ui.error(t('keySaveError', { message }));
      throw err;
    }

    const keyFilePath = path.join(codexHome, 'opencode-api-key.txt');
    const packaged = Boolean(process.pkg);
    let authCommand = process.execPath;
    let authArgs = [];
    try {
      fs.mkdirSync(codexHome, { recursive: true });
      fs.writeFileSync(keyFilePath, apiKey, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(keyFilePath, 0o600);
      } catch {
        // Windows ignores POSIX mode bits; the user profile directory already restricts access.
      }
      if (packaged) {
        // Single-file executable: copy ourselves as the command-backed auth helper.
        const helperExe = path.join(codexHome, process.platform === 'win32' ? 'opencode-auth.exe' : 'opencode-auth');
        let shouldCopy = true;
        try {
          shouldCopy = !fs.existsSync(helperExe) || fs.statSync(helperExe).size !== fs.statSync(process.execPath).size;
        } catch {
          shouldCopy = true;
        }
        if (shouldCopy) {
          const tmp = `${helperExe}.${process.pid}.tmp`;
          fs.copyFileSync(process.execPath, tmp);
          try {
            fs.chmodSync(tmp, 0o755);
          } catch {
            // ignore on Windows
          }
          try {
            if (fs.existsSync(helperExe)) fs.unlinkSync(helperExe);
          } catch {
            // existing helper may be in use; keep it if rename fails below
          }
          try {
            fs.renameSync(tmp, helperExe);
          } catch (renameErr) {
            try {
              fs.rmSync(tmp, { force: true });
            } catch {
              // ignore
            }
            if (!fs.existsSync(helperExe)) throw renameErr;
          }
        }
        authCommand = helperExe;
        authArgs = ['--print-api-key', keyFilePath];
        ui.success(t('authHelperSaved', { path: helperExe }));
      } else {
        const authHelperPath = path.join(codexHome, 'opencode-auth.js');
        const authSource = fs.readFileSync(path.join(__dirname, '..', 'assets', 'opencode-auth.js'), 'utf8');
        fs.writeFileSync(authHelperPath, authSource, 'utf8');
        authCommand = process.execPath;
        authArgs = [authHelperPath];
        ui.success(t('authHelperSaved', { path: authHelperPath }));
      }
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      ui.error(t('authHelperSaveError', { message }));
      throw err;
    }

    const sandboxCheck = checkWindowsSandbox({ configPath });
    const result = patchCodexConfig({
      configPath,
      model,
      providerId: 'opencode-go',
      providerName: 'OpenCode Go',
      extraProviders: [{ id: 'opencode', name: 'OpenCode' }],
      baseUrl,
      catalogUrl,
      envKey: 'OPENCODE_API_KEY',
      authCommand,
      authArgs,
      authRefreshIntervalMs: 240000,
      authTimeoutMs: 15000,
      windowsSandbox: sandboxCheck.needsFix ? sandboxCheck.recommendedSandbox : undefined,
    });
    if (result.changed) ui.success(t('configUpdated', { path: configPath }));
    else ui.info(t('configUnchanged', { path: configPath }));
    if (result.backupPath) ui.info(t('backupCreated', { path: result.backupPath }));
    if (sandboxCheck.needsFix) {
      ui.warn(t('windowsSandboxBug', { version: sandboxCheck.version || '?' }));
      ui.success(
        t('windowsSandboxFixed', {
          sandbox: sandboxCheck.recommendedSandbox,
          path: configPath,
        })
      );
    }

    const chosen = models.find((item) => item.slug === model);
    ui.info(t('providerLabel', { provider: 'opencode-go (+ alias opencode)', baseUrl }));
    ui.info(t('catalogLabel', { url: catalogUrl }));
    ui.info(t('defaultModelLabel', { name: chosen ? chosen.display_name || chosen.slug : model, slug: model }));
    ui.info('');
    ui.success(t('nextStepsTitle'));
    ui.info(t('nextSteps'));
  } finally {
    ui.close();
  }
}

module.exports = { main, parseArgs, promptApiKey };
