import { Command } from 'commander';
import { currentRuntime } from '@zhin.js/kernel/js-runtime';
import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import { exec } from 'child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'util';
import { formatCompact } from '@zhin.js/logger';
import { readPluginConfigurationMap } from '@zhin.js/kernel';
import {
  diagnoseAIDependencies,
  formatAIDependencyFixCommand,
  isAiEnabledInConfig,
  mergeDependenciesIntoPackageJson,
  packagesNeedingAiStackFix,
  diagnoseOptionalPeers,
  optionalPeerProblems,
  optionalPeersToDeclare,
  formatOptionalPeerFixCommand,
  diagnoseUpgradeToL4,
  diagnoseZhinStackDependencies,
  formatZhinStackFixCommand,
  packagesNeedingZhinStackFix,
  applyProjectConfigPlan,
  createProjectConfigPlan,
  loadProjectConfig,
  diagnoseConsoleConfig,
  diagnoseDecisionConfig,
  scaffoldDependencyRange,
  withScaffoldVersionRanges,
  type ConsoleConfigDiagnosis,
} from 'create-zhin-app/wizard';
import { logger } from '../utils/logger.js';
import { probeGateway } from '../utils/gateway.js';
import { DEFAULT_HTTP_PORT, InvalidHttpPortError, resolveHttpConfig, DEPENDENCY_TRANSACTION_BUSY_MESSAGE, withDependencyTransactionLock } from '@zhin.js/http';
import { diagnoseGatewayStorage } from '../utils/gateway-storage-check.js';
import { CREATE_PROJECT_COMMAND, conflictingConfigMessage, locateProjectRoot, notAProjectMessage, rerunAtRoot } from '../utils/project-root.js';
import { diagnosePromptCache } from '../utils/prompt-cache-check.js';
import { loadProviderResolver } from './usage.js';
import { botInstructionsFile } from '../utils/bot-bootstrap.js';
import {
  detectLegacyConfig,
  findConfigFile,
  formatLegacyConfigHint,
  formatNodeRequirementMessage,
  loadRuntimeEnvironmentLayers,
  readConfig,
} from '@zhin.js/gateway/project';
import { findMissingEndpointFields, loadPluginSchemaJson } from '../utils/adapter-endpoints-check.js';
import { diagnoseApprovalChannelConfig } from '../utils/approval-config-check.js';
import { describeDuplicateZhinInstances, formatDuplicateZhinInstances } from '../utils/dev-link.js';
import { retiredPackagesResult } from '../utils/retired-packages-check.js';
import { formatPendingGatewayPort, pendingGatewayPort } from '../utils/gateway-config-restart.js';
import { formatGatewayVersionSkew, gatewayVersionSkew, installedGatewayVersion } from '../utils/gateway-version.js';
import {
  formatRecordedFailure, readRuntimeFailureJournal, readRuntimeState, RUNTIME_FAILURES_FILE, type RuntimeState,
} from '../utils/runtime-state.js';
import { nativeModuleFixCommand, probeGatewayNativeModule } from '../utils/native-build-deps.js';
import { describePortOwner, findLegacyServiceFiles, legacyServiceFilesCheck } from '../utils/doctor-project-checks.js';
import { compareInstalledVersions, declaredZhinDependencies, detectPnpmVersion, explainVersionMismatch, installingPnpmVersion, installedSatisfies } from '../utils/installed-versions.js';
import {
  createConfigDocument, fetchReadiness, formatConfigSecretPath, formatLiteralConfigSecretWarning, updateDotenvFile,
} from '@zhin.js/runtime';
import { findProjectLiteralSecrets, moveLiteralSecretsToEnv } from '@zhin.js/gateway/config';
import { checkAmbientJudgeMigration, checkRetiredAmbientTriggerKeys, readAmbientJudgeView } from '../utils/ambient-judge-check.js';
import { checkGenericServiceLabels } from '../utils/service-label-check.js';
import { localInstanceClient } from './ai.js';

const execAsync = promisify(exec);
const CONSOLE_URL = 'https://console.zhin.dev';
const TROUBLESHOOTING_URL = 'https://zhin.js.org/troubleshooting/';
const SANDBOX_PLUGIN = '@zhin.js/adapter-sandbox';

export interface CheckResult {
  name: string;
  /** `info`: worth knowing, nothing to fix (not counted as a warning). */
  status: 'ok' | 'info' | 'warn' | 'error';
  message: string;
  fix?: string;
}

/** Marker the gateway's IAM service keeps while a Console owner exists (read offline). */
const CONSOLE_INITIALIZED_MARKER = path.join('.zhin', 'console-iam.initialized');

export const doctorCommand = new Command('doctor')
  .alias('health')
  .description('检查系统环境和项目配置')
  .option('--fix', '自动修复可修复的问题')
  .option('--verbose', '再次显示只提示一次的记录（如插话判断迁移结果）')
  .option('--upgrade-l4', '诊断 minimal→L4 升级路径（AI 栈 + optional peer）')
  .option('--live <host-url>', '检查运行中的 Host；自定义 API base 可包含在 URL 路径中')
  .option('--json', '以 JSON 输出检查结果（支持离线诊断与 --live 就绪报告）')
  .action(async (options) => {
    if (options.live) {
      try {
        const report = await fetchReadiness(options.live);
        if (options.json) console.log(JSON.stringify(report, null, 2));
        else {
          console.log(report.ready ? '✓ Runtime ready' : '✗ Runtime not ready');
          for (const check of report.checks) {
            console.log(`${check.ready ? '✓' : '✗'} ${check.component}: ${check.reason}`);
            if (check.remediation) console.log(`  ${check.remediation}`);
          }
        }
        process.exitCode = report.ready ? 0 : 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Readiness request failed';
        if (options.json) console.log(JSON.stringify({ ready: false, error: message }));
        else console.error(message);
        process.exitCode = 1;
      }
      return;
    }
    const asJson = options.json === true;
    if (!asJson) {
      console.log(chalk.blue('🏥 Zhin.js 健康检查'));
      console.log('');
    }

    const results: CheckResult[] = [];
    const cwd = process.cwd();
    // Several checks need the project manifest: parse it once per run.
    const projectPackagePath = path.join(cwd, 'package.json');
    let projectPackage: Promise<Record<string, any>> | undefined;
    const readProjectPackage = (): Promise<Record<string, any>> =>
      (projectPackage ??= fs.readJSON(projectPackagePath));

    if (options.upgradeL4) {
      const location = diagnoseProjectLocation(cwd, ['zhin', 'doctor', '--upgrade-l4', ...(options.fix ? ['--fix'] : [])]);
      if (location) {
        // Outside a project root the environment checks still run (the L4 diagnosis needs the root).
        printDoctorResults([...await diagnoseEnvironment(), location], options.fix === true, asJson);
        return;
      }
      const configPath = findConfigFile(cwd);
      let config: Record<string, unknown> = {};
      if (configPath) {
        try {
          config = await readConfig(path.join(cwd, configPath)) as Record<string, unknown>;
        } catch {
          config = {};
        }
      }
      const upgrade = diagnoseUpgradeToL4(cwd, config);
      let fixed = false;
      if (options.fix && upgrade.fixCommand) {
        const deps: Record<string, string> = {};
        for (const name of upgrade.missingAiDeps) {
          deps[name] = scaffoldDependencyRange(name);
        }
        if (Object.keys(deps).length > 0) {
          await mergeManifestDependencies(cwd, deps);
        }
        for (const peer of [upgrade.optionalPeers.speech, upgrade.optionalPeers.htmlRenderer]) {
          if (peer && optionalPeersToDeclare(peer).length > 0) {
            await mergeManifestDependencies(cwd, Object.fromEntries(
              optionalPeersToDeclare(peer).map((name) => [name, scaffoldDependencyRange(name)]),
            ));
          }
        }
        fixed = true;
      }
      if (asJson) {
        console.log(JSON.stringify({ mode: 'upgrade-l4', ...upgrade, fixed }, null, 2));
        return;
      }
      console.log(chalk.cyan('L4 升级诊断'));
      if (upgrade.missingAiDeps.length > 0) {
        console.log(chalk.yellow(`  缺少 AI 依赖: ${upgrade.missingAiDeps.join(', ')}`));
      } else {
        console.log(chalk.green('  AI 依赖: 已就绪'));
      }
      if (upgrade.missingOptionalPeers.length > 0) {
        console.log(chalk.yellow(`  缺少 optional peer: ${upgrade.missingOptionalPeers.join(', ')}`));
      }
      if (upgrade.fixCommand) {
        console.log(chalk.gray(`  修复: ${upgrade.fixCommand}`));
      }
      console.log(chalk.gray('\n建议配置增量:'));
      for (const line of upgrade.configSnippets) {
        console.log(chalk.gray(`  ${line}`));
      }
      console.log('');
      if (fixed) {
        console.log(chalk.green('已写入 package.json，请运行 pnpm install'));
      }
      return;
    }

    // 1–2. Node.js 与 pnpm
    results.push(...await diagnoseEnvironment());

    // 2b. 项目位置：非项目目录只报这一条并停下，不跑依赖项目的检查，也不让 --fix 写文件
    const location = diagnoseProjectLocation(cwd, ['zhin', 'doctor', ...(options.fix ? ['--fix'] : [])]);
    if (location) {
      results.push(location);
      printDoctorResults(results, options.fix === true, asJson);
      return;
    }

    // 3. 检查配置文件（存在且可解析；解析失败给出行号）
    let existingConfig = findConfigFile(cwd) ?? undefined;
    let loadedConfig: Record<string, unknown> | null = null;
    let configParseFailed = false;

    const legacyConfig = await detectLegacyConfig(cwd);
    if (existingConfig && legacyConfig.legacy) {
      // v1 layouts cannot be read by the v2 schema; skip config-dependent checks.
      configParseFailed = true;
      results.push({
        name: '配置版本',
        status: 'error',
        message: formatLegacyConfigHint(legacyConfig),
        fix: 'zhin stop && zhin migrate instances && zhin migrate instances --apply',
      });
    } else if (existingConfig) {
      try {
        await readConfig(path.join(cwd, existingConfig));
        results.push({
          name: '配置文件',
          status: 'ok',
          message: `${existingConfig} 可正常解析`
        });
      } catch (err) {
        configParseFailed = true;
        const line = extractConfigErrorLine(err);
        const brief = (err instanceof Error ? err.message : String(err)).split('\n')[0];
        results.push({
          name: '配置文件',
          status: 'error',
          message: `${existingConfig} 解析失败${line ? `（第 ${line} 行）` : ''}: ${brief}`,
          fix: `修复 ${existingConfig} 语法错误后重跑 zhin doctor`
        });
      }
    } else {
      results.push({
        name: '配置文件',
        status: 'warn',
        message: '未找到配置文件',
        fix: options.fix ? '将创建默认配置' : 'zhin setup'
      });
      
      if (options.fix) {
        // 创建默认配置
        await createDefaultConfig(cwd);
        existingConfig = 'zhin.config.yml';
        logger.info(formatCompact( { cmd: 'doctor', op: 'create_config', file: 'zhin.config.yml' }));
      }
    }

    if (existingConfig && !configParseFailed) {
      const configPath = path.join(cwd, existingConfig);
      try {
        const loaded = loadProjectConfig(cwd, configPath);
        loadedConfig = loaded.status === 'loaded'
          ? loaded.config
          : await readConfig(configPath) as Record<string, unknown>;
        if (loadedConfig.ai && typeof loadedConfig.ai === 'object' && 'decisions' in loadedConfig.ai) {
          try {
            const decisionPackage = fs.existsSync(projectPackagePath) ? await readProjectPackage() : {};
            const decisionIssues = diagnoseDecisionConfig({ config: loadedConfig, packageJson: decisionPackage });
            if (decisionIssues.length) {
              results.push({ name: '结构化决策配置', status: 'error', message: decisionIssues.join('；'), fix: 'zhin setup --decisions' });
            } else {
              results.push({ name: '结构化决策配置', status: 'ok', message: '决策服务本地配置检查通过；启动时验证实际资源（未调用外部 API）' });
            }
          } catch {
            results.push({ name: '结构化决策配置', status: 'warn', message: '无法读取 package.json 以检查决策插件绑定', fix: '修复 package.json 后重跑 zhin doctor' });
          }
        }
        const approvalDiagnosis = diagnoseApprovalChannelConfig(loadedConfig);
        if (approvalDiagnosis) results.push({ name: '审批渠道', ...approvalDiagnosis });
        let diagnosis: ConsoleConfigDiagnosis = diagnoseConsoleConfig(loadedConfig);
        const canFixConfig = loaded.status === 'loaded' && loaded.writable;

        if (options.fix && canFixConfig) {
          const plan = createProjectConfigPlan({
            loaded,
            ensureConsole: true,
            ensureSandbox: true,
            ensureHttp: true,
          });
          if (await applyProjectConfigPlan(plan)) {
            loadedConfig = plan.after;
            diagnosis = diagnoseConsoleConfig(loadedConfig);
            logger.info(formatCompact({ cmd: 'doctor', op: 'fix_console_config', file: existingConfig }));
          }
        }

        if (diagnosis.missingSandboxPlugin) {
          let sandboxInstalled = false;
          if (fs.existsSync(projectPackagePath)) {
            try {
              const pkg = await readProjectPackage();
              sandboxInstalled = Boolean(pkg.dependencies?.[SANDBOX_PLUGIN] || pkg.devDependencies?.[SANDBOX_PLUGIN]);
            } catch {
              sandboxInstalled = false;
            }
          }
          if (!sandboxInstalled) {
            results.push({
              name: 'Sandbox 首跑',
              status: 'ok',
              message: '未安装 @zhin.js/adapter-sandbox（最小模板默认不预装，如需本地沙盒试聊可运行 zhin install @zhin.js/adapter-sandbox）',
            });
          } else {
            results.push({
              name: 'Sandbox 首跑',
              status: 'warn',
              message: '未启用 @zhin.js/adapter-sandbox，首跑沙盒页不可用',
              fix: options.fix
                ? (canFixConfig ? '已写入配置' : `请手动添加到 ${existingConfig}`)
                : `zhin doctor --fix 或在 ${existingConfig} 中启用 ${SANDBOX_PLUGIN}`,
            });
          }
        } else {
          results.push({
            name: 'Sandbox 首跑',
            status: 'ok',
            message: 'Sandbox 插件已启用',
          });
        }

        if (diagnosis.missingConsoleOrigin || diagnosis.missingHttpToken) {
          const details = [
            diagnosis.missingConsoleOrigin ? `缺少 CORS Origin ${CONSOLE_URL}` : null,
            diagnosis.missingHttpToken ? '缺少 http.token' : null,
          ].filter(Boolean).join('；');
          results.push({
            name: 'Console 登录条件',
            status: 'warn',
            message: details,
            fix: options.fix
              ? (canFixConfig ? '已补全配置' : `请手动更新 ${existingConfig}`)
              : `检查 http.token / http.corsOrigins，见 ${TROUBLESHOOTING_URL}`,
          });
        } else {
          results.push({
            name: 'Console 登录条件',
            status: 'ok',
            message: `Token 与 ${CONSOLE_URL} CORS 已配置`,
          });
        }
      } catch {
        results.push({
          name: 'Console 首跑配置',
          status: 'warn',
          message: '无法读取配置以检查 Console / Sandbox 条件',
          fix: TROUBLESHOOTING_URL,
        });
      }
    }

    // 4. 检查引导文件（SOUL/TOOLS/AGENTS 是 AI 人格与记忆文件，仅启用 AI 时检查，
    // 避免 IM-only 首跑项目收到误导性警告）
    let aiEnabledForBootstrap = false;
    try {
      const configForBootstrap: Record<string, unknown> | null = loadedConfig
        ?? (existingConfig ? await readConfig(path.join(cwd, existingConfig)) as Record<string, unknown> : null);
      aiEnabledForBootstrap = configForBootstrap ? isAiEnabledInConfig(configForBootstrap) : false;
    } catch {
      aiEnabledForBootstrap = false;
    }
    if (aiEnabledForBootstrap) {
    // The bot reads BOT.md when present, else AGENTS.md (#1250).
    const bootstrapFiles = ['SOUL.md', 'TOOLS.md', botInstructionsFile(cwd)];
    const missingBootstrap: string[] = [];
    
    for (const file of bootstrapFiles) {
      const filePath = path.join(cwd, file);
      if (!fs.existsSync(filePath)) {
        missingBootstrap.push(file);
      }
    }
    
    if (missingBootstrap.length === 0) {
      results.push({
        name: '引导文件',
        status: 'ok',
        message: '所有引导文件都存在'
      });
    } else {
      results.push({
        name: '引导文件',
        status: 'warn',
        message: `缺少: ${missingBootstrap.join(', ')}`,
        fix: options.fix ? '将创建缺失的引导文件' : 'zhin setup --bootstrap'
      });
      
      if (options.fix) {
        await createMissingBootstrapFiles(cwd, missingBootstrap);
        logger.info(formatCompact( { cmd: 'doctor', op: 'create_bootstrap', files: missingBootstrap.join(', ') }));
      }
    }
    }

    // 5. 检查 package.json
    if (fs.existsSync(projectPackagePath)) {
      try {
        const pkg = await readProjectPackage();
        const hasZhin = pkg.dependencies?.['zhin.js'] || pkg.devDependencies?.['zhin.js'];
        
        results.push({
          name: 'package.json',
          status: hasZhin ? 'ok' : 'warn',
          message: hasZhin ? '已配置 zhin.js' : '未安装 zhin.js',
          fix: hasZhin ? undefined : 'pnpm install zhin.js'
        });
      } catch (err: unknown) {
        results.push({
          name: 'package.json',
          status: 'error',
          message: `解析失败: ${err instanceof Error ? err.message : String(err)}`
        });
      }
    } else {
      // Not reached after 2b (a project root has a package.json) unless it is removed mid-run.
      results.push({
        name: 'package.json',
        status: 'warn',
        message: '不存在：实例启动需要依赖 zhin.js 的 package.json',
        fix: `新建项目用 ${CREATE_PROJECT_COMMAND}；已有配置的目录运行 pnpm init && pnpm add zhin.js`
      });
    }

    // 5b. 检查 Zhin 生态依赖（zhin.js / plugins / database）
    if (existingConfig && !configParseFailed) {
      try {
        const config = loadedConfig ?? await readConfig(path.join(cwd, existingConfig));
        const pkg = fs.existsSync(projectPackagePath) ? await readProjectPackage() : {};
        const zhinDiagnosis = diagnoseZhinStackDependencies(cwd, config as Record<string, unknown>, pkg);
        const zhinFixPackages = packagesNeedingZhinStackFix(zhinDiagnosis);
        if (zhinFixPackages.length > 0) {
          const fixCmd = formatZhinStackFixCommand(zhinFixPackages, zhinDiagnosis.required, cwd);
          const detailParts = [
            zhinDiagnosis.missingFromPackageJson.length > 0
              ? `缺少: ${zhinDiagnosis.missingFromPackageJson.join(', ')}`
              : '',
            zhinDiagnosis.outdatedInPackageJson.length > 0
              ? `版本过旧: ${zhinDiagnosis.outdatedInPackageJson.join(', ')}`
              : '',
            zhinDiagnosis.incompatibleInstalled.map((issue) => issue.reason).join('；'),
          ].filter(Boolean);
          results.push({
            name: 'Zhin 生态依赖',
            status: 'error',
            message: detailParts.join('；') || 'package.json 与 zhin.config 不匹配',
            fix: options.fix ? '将写入 package.json' : fixCmd,
          });
          if (options.fix) {
            const changed = await mergeManifestDependencies(cwd, withScaffoldVersionRanges(zhinDiagnosis.required));
            if (changed) {
              logger.info(formatCompact({
                cmd: 'doctor',
                op: 'add_zhin_deps',
                packages: zhinFixPackages.join(','),
              }));
            }
          }
        } else if (zhinDiagnosis.notInstalled.length > 0) {
          results.push({
            name: 'Zhin 生态依赖',
            status: 'warn',
            message: `已声明但未安装: ${zhinDiagnosis.notInstalled.join(', ')}`,
            fix: 'pnpm install',
          });
        } else {
          results.push({
            name: 'Zhin 生态依赖',
            status: 'ok',
            message: 'zhin.js 与配置中的 @zhin.js/* 插件已对齐',
          });
        }
      } catch {
        results.push({
          name: 'Zhin 生态依赖',
          status: 'warn',
          message: '无法读取配置以检查 Zhin 生态依赖',
        });
      }
    }

    // 5c. 已安装版本与 package.json 声明一致（pnpm 11 的 minimumReleaseAge 会让新版本装不上，#1250）
    if (fs.existsSync(projectPackagePath) && fs.existsSync(path.join(cwd, 'node_modules'))) {
      try {
        const pkg = await readProjectPackage();
        const mismatched = compareInstalledVersions(cwd, declaredZhinDependencies(pkg))
          .filter(row => row.status === 'mismatch');
        if (mismatched.length > 0) {
          const pnpmVersion = installingPnpmVersion(pkg, () => detectPnpmVersion(cwd));
          results.push({
            name: 'Zhin 已安装版本',
            status: 'warn',
            message: mismatched.map(row => `${row.name} 已安装 ${row.after}，不满足 package.json 声明的 ${row.declared}`).join('；'),
            fix: `${explainVersionMismatch(cwd, pkg, mismatched[0]!, pnpmVersion)}；修复后运行 pnpm install`,
          });
        }
      } catch {
        // package.json 不可读：上面的 package.json 检查已报告
      }
    }

    // 6. 检查 AI 依赖（zhin.js 1.1.x：配置启用 AI 时需单独安装 agent 栈）
    if (existingConfig && !configParseFailed) {
      try {
        const config = loadedConfig ?? await readConfig(path.join(cwd, existingConfig));
        if (isAiEnabledInConfig(config)) {
          const aiDiagnosis = diagnoseAIDependencies(cwd, config);
          if (aiDiagnosis) {
            const providerLabel = aiDiagnosis.provider ? ` (${aiDiagnosis.provider})` : '';
            const fixPackages = packagesNeedingAiStackFix(aiDiagnosis);
            const incompatibleMsg = aiDiagnosis.incompatibleInstalled
              .map((issue) => issue.reason)
              .join('；');
            const outdatedMsg = aiDiagnosis.outdatedInPackageJson.length > 0
              ? `版本过旧: ${aiDiagnosis.outdatedInPackageJson.join(', ')}`
              : '';

            if (fixPackages.length > 0) {
              const fixCmd = formatAIDependencyFixCommand(fixPackages, aiDiagnosis.required, cwd);
              const detailParts = [
                aiDiagnosis.missingFromPackageJson.length > 0
                  ? `缺少: ${aiDiagnosis.missingFromPackageJson.join(', ')}`
                  : '',
                outdatedMsg,
                incompatibleMsg,
              ].filter(Boolean);
              results.push({
                name: 'AI 依赖',
                status: 'error',
                message: `已启用 AI${providerLabel}${detailParts.length ? `，${detailParts.join('；')}` : ''}`,
                fix: options.fix ? '将写入 package.json' : fixCmd,
              });
              if (options.fix) {
                const changed = await mergeManifestDependencies(cwd, withScaffoldVersionRanges(aiDiagnosis.required));
                if (changed) {
                  logger.info(formatCompact({
                    cmd: 'doctor',
                    op: 'add_ai_deps',
                    packages: fixPackages.join(','),
                  }));
                }
              }
            } else if (aiDiagnosis.notInstalled.length > 0) {
              results.push({
                name: 'AI 依赖',
                status: 'warn',
                message: `已声明但未安装: ${aiDiagnosis.notInstalled.join(', ')}`,
                fix: 'pnpm install',
              });
            } else {
              results.push({
                name: 'AI 依赖',
                status: 'ok',
                message: `AI 栈已就绪${providerLabel}`,
              });
            }
          }
        }
      } catch {
        results.push({
          name: 'AI 依赖',
          status: 'warn',
          message: '无法读取配置以检查 AI 依赖',
        });
      }

      // 6b. optional peer（speech / HTML 渲染）
      try {
        const config = loadedConfig ?? await readConfig(path.join(cwd, existingConfig));
        const peerDiagnosis = diagnoseOptionalPeers(cwd, config as Record<string, unknown>);
        for (const [label, peer] of [
          ['Speech (@zhin.js/speech)', peerDiagnosis.speech],
          ['HTML Renderer (@zhin.js/components/html)', peerDiagnosis.htmlRenderer],
        ] as const) {
          if (!peer?.required) continue;
          const missing = optionalPeerProblems(peer);
          if (missing.length === 0) {
            results.push({
              name: label,
              status: 'ok',
              message: `已安装 (${peer.reason})`,
            });
            continue;
          }
          const fixCmd = formatOptionalPeerFixCommand(peer);
          results.push({
            name: label,
            status: 'warn',
            message: `需要 ${peer.packageNames.join(' 与 ')}（${peer.reason}），缺少: ${missing.map((name) => peer.outdated.includes(name) ? `${name}（已装版本太旧）` : name).join(', ')}`,
            fix: options.fix ? '将写入 package.json' : fixCmd,
          });
          if (options.fix && optionalPeersToDeclare(peer).length > 0) {
            await mergeManifestDependencies(cwd, Object.fromEntries(
              optionalPeersToDeclare(peer).map((name) => [name, scaffoldDependencyRange(name)]),
            ));
          }
        }
      } catch {
        results.push({
          name: 'Optional peer',
          status: 'warn',
          message: '无法读取配置以检查 speech / HTML 渲染',
        });
      }
    }

    // 6c. 适配器 endpoints 配置完整性（对照各适配器 schema.json 的 endpoints.items.required）
    if (existingConfig && !configParseFailed) {
      try {
        const config = (loadedConfig ?? await readConfig(path.join(cwd, existingConfig))) as Record<string, unknown>;
        const plugins = readPluginConfigurationMap(config, existingConfig);
        const issues: string[] = [];
        let checkedEndpoints = 0;
        {
          for (const [key, confRaw] of Object.entries(plugins)) {
            if (!confRaw || typeof confRaw !== 'object' || Array.isArray(confRaw)) continue;
            const conf = confRaw as Record<string, unknown>;
            if (!Array.isArray(conf.endpoints) || conf.endpoints.length === 0) continue;
            const schema = loadPluginSchemaJson(cwd, key);
            if (!schema) continue;
            checkedEndpoints += conf.endpoints.length;
            for (const issue of findMissingEndpointFields(schema, conf)) {
              issues.push(`${key} endpoint「${issue.endpoint}」缺少 ${issue.missing.join(', ')}`);
            }
          }
        }
        if (issues.length > 0) {
          results.push({
            name: '适配器配置',
            status: 'error',
            message: issues.join('；'),
            fix: `补全 ${existingConfig} 中对应 endpoints 字段（如 QQ 的 appid/secret）后重跑 zhin doctor`,
          });
        } else {
          results.push({
            name: '适配器配置',
            status: 'ok',
            message: checkedEndpoints > 0 ? `${checkedEndpoints} 个 endpoint 必填字段完整` : '未声明带 endpoints 的适配器',
          });
        }
      } catch {
        results.push({
          name: '适配器配置',
          status: 'warn',
          message: '无法读取配置以检查适配器 endpoints',
        });
      }
    }

    // 7. 检查 node_modules
    const nodeModulesPath = path.join(cwd, 'node_modules');
    if (fs.existsSync(nodeModulesPath)) {
      results.push({
        name: '依赖安装',
        status: 'ok',
        message: 'node_modules 存在'
      });
    } else {
      results.push({
        name: '依赖安装',
        status: 'warn',
        message: 'node_modules 不存在',
        fix: 'pnpm install'
      });
    }

    // 7a. 已并入或停更的 @zhin.js 包（#1250 retired-package-not-flagged）：它们的最后版本仍依赖旧的
    // Zhin 包，会在 node_modules 里拖进第二份 runtime / plugin-runtime，先删依赖再谈 overrides。
    if (fs.existsSync(projectPackagePath)) results.push(retiredPackagesResult(cwd));

    // 7b. 同名 zhin 包是否解析到多份实例（Token / instanceof 不互通，generation 会硬错误）
    if (fs.existsSync(nodeModulesPath)) {
      try {
        const duplicates = describeDuplicateZhinInstances(cwd);
        if (duplicates.size > 0) {
          // #1250: name who pulls in each copy (like `pnpm why`) and the concrete edit.
          const { lines, fixes } = formatDuplicateZhinInstances(duplicates);
          results.push({
            name: 'Zhin 包单实例',
            status: 'warn',
            message: `同名包解析到多个物理位置：${lines.join('；')}`,
            fix: [
              ...fixes,
              '用 pnpm add 接入的独立插件请先 pnpm remove，改用 zhin dev link <插件目录>；联调本地源码请运行 zhin dev link <zhin 源码路径>；否则统一版本后运行 pnpm dedupe（详见 authoring/local-dev）',
            ].join('；'),
          });
        } else {
          results.push({ name: 'Zhin 包单实例', status: 'ok', message: '每个 zhin 包只解析到一份实例' });
        }
      } catch {
        results.push({ name: 'Zhin 包单实例', status: 'warn', message: '无法检查 node_modules 中的 zhin 包实例' });
      }
    }

    // 7c. 网关原生依赖 node-pty（Console 终端）：pnpm 10+ 默认跳过其构建脚本（#1250）。
    // 子进程在项目目录解析网关后加载，不经 CLI 自己的依赖树；项目未安装网关时跳过。
    if (fs.existsSync(nodeModulesPath)) {
      const probe = await probeGatewayNativeModule(cwd);
      if (probe.status === 'ok') {
        results.push({ name: '终端依赖 node-pty', status: 'ok', message: '可加载（Console 终端可用）' });
      } else if (probe.status === 'failed') {
        const pkg = await readProjectPackage().catch(() => ({}));
        results.push({
          name: '终端依赖 node-pty',
          status: 'warn',
          message: `无法加载（${probe.reason}）：Console 的本地终端不可用，其余功能不受影响。pnpm 10+ 默认跳过原生依赖的构建脚本`,
          fix: nativeModuleFixCommand(cwd, pkg),
        });
      }
    }

    // 本项目的管理网关（ADR 0054）：端口检查与 HTTP_TOKEN 检查都要知道它是否在运行
    const gateway = await probeGateway({ root: cwd }).catch(() => undefined);

    // 8. 检查端口占用：按启动时的方式解析 http.port（展开 .env 中的 ${VAR}；未配置时为默认端口）
    let httpPort: number | undefined = DEFAULT_HTTP_PORT;
    let httpTls = false;
    let httpHost: string | undefined;
    if (existingConfig && !configParseFailed) {
      const resolved = await resolveEffectiveHttpPort(cwd, existingConfig);
      if (resolved.status === 'ok') { httpPort = resolved.port ?? DEFAULT_HTTP_PORT; httpTls = resolved.tls === true; httpHost = resolved.host; }
      else {
        httpPort = undefined;
        results.push({
          name: 'HTTP 端口',
          status: 'error',
          message: resolved.message,
          fix: `zhin config set http.port ${DEFAULT_HTTP_PORT} --offline（或在 .env 中把引用的变量设为 1–65535 的整数）`,
        });
      }
    }
    if (httpPort === 0) {
      results.push({ name: 'HTTP 端口', status: 'ok', message: 'http.port 为 0：启动时由系统分配空闲端口' });
      httpPort = undefined;
    }
    if (httpPort !== undefined) {
      const port = httpPort;
      try {
        const { stdout } = await execAsync(`lsof -i:${port} || (ss -lntp | grep :${port}) 2>/dev/null`);
        if (stdout.trim() && gateway?.gateway.ports.includes(port)) {
          // Held by this project's own gateway: that is the expected listener, not a conflict.
          results.push({
            name: `端口 ${port}`,
            status: 'ok',
            message: `由本项目的管理网关监听（pid ${gateway.gateway.pid}）`,
          });
        } else if (stdout.trim()) {
          // #1250: ask the occupant's /pub/health (no credentials) whether it is a Zhin gateway, and whose.
          results.push({ name: `端口 ${port}`, ...await describePortOwner(port, cwd, { tls: httpTls, ...(httpHost ? { host: httpHost } : {}) }) });
        } else {
          results.push({
            name: `端口 ${port}`,
            status: 'ok',
            message: '可用'
          });
        }
      } catch {
        results.push({
          name: `端口 ${port}`,
          status: 'ok',
          message: '可用'
        });
      }
    }

    // 8b. 旧版脚手架留在项目根目录的服务文件（ADR 0062 §2）：只提示，不删除
    const legacyServiceFiles = legacyServiceFilesCheck(findLegacyServiceFiles(cwd));
    if (legacyServiceFiles) results.push({ name: '旧服务文件', ...legacyServiceFiles });

    // 9. 检查 TypeScript：项目自己装的版本（node_modules），不是 PATH 上的全局 tsc（#1250）
    if (fs.existsSync(path.join(cwd, 'tsconfig.json'))) {
      const pkg = await readProjectPackage().catch(() => ({} as Record<string, any>));
      const globalTsc = async () => execAsync('tsc --version').then(({ stdout }) => stdout.trim(), () => undefined);
      results.push(await diagnoseTypeScript(cwd, pkg, globalTsc));
    }

    // 10. 检查环境变量文件
    const envFile = path.join(cwd, '.env');
    if (fs.existsSync(envFile)) {
      results.push({
        name: '环境变量',
        status: 'ok',
        message: '.env 文件存在'
      });
    } else {
      results.push({
        name: '环境变量',
        status: 'warn',
        message: '.env 文件不存在',
        fix: options.fix ? '将创建 .env 文件（含随机初始化令牌 HTTP_TOKEN）' : '手动创建 .env 文件'
      });

      if (options.fix) {
        // Never a fixed value: a predictable bootstrap token lets anyone create the owner first.
        // Locked atomic write; a new .env is created 0600 (ADR 0057).
        await updateDotenvFile(envFile, current => current === '' ? `# Zhin.js 环境变量\n${bootstrapTokenEnvLines()}` : undefined);
        logger.info(formatCompact( { cmd: 'doctor', op: 'create_env', file: '.env' }));
      }
    }

    // 10b. HTTP_TOKEN：初始化令牌（ADR 0049），只在创建首个 Console 所有者之前有效
    let envContent = fs.existsSync(envFile) ? await fs.readFile(envFile, 'utf-8') : '';
    const fileToken = readEnvValue(envContent, 'HTTP_TOKEN');
    const environmentToken = process.env.HTTP_TOKEN?.trim() || undefined;
    let httpTokenSet = Boolean(environmentToken) || fileToken !== undefined;
    let weak = (environmentToken !== undefined && isWeakBootstrapToken(environmentToken))
      || (environmentToken === undefined && fileToken !== undefined && isWeakBootstrapToken(fileToken));
    // Once a Console owner exists the bootstrap token is refused everywhere (ADR 0049): nothing to fix.
    const consoleInitialized = gateway?.consoleInitialized ?? fs.existsSync(path.join(cwd, CONSOLE_INITIALIZED_MARKER));
    if (consoleInitialized) {
      results.push({
        name: 'HTTP_TOKEN',
        status: httpTokenSet ? 'info' : 'ok',
        message: httpTokenSet
          ? `Console 已初始化：初始化后此令牌一律被拒绝，可从 ${environmentToken !== undefined ? '环境变量' : '.env'} 删除 HTTP_TOKEN`
          : 'Console 已初始化，无需初始化令牌',
      });
    } else if (options.fix && fs.existsSync(envFile) && (!httpTokenSet || (weak && fileToken !== undefined && environmentToken === undefined))) {
      let replacedExisting = false;
      envContent = await updateDotenvFile(envFile, current => {
        // The first assignment (even an empty one) takes the fresh token; later duplicates are dropped.
        const replaced = replaceEnvAssignment(current, 'HTTP_TOKEN', bootstrapTokenEnvLines().split('\n')[1]!);
        replacedExisting = replaced !== undefined;
        return replaced ?? `${current}${current === '' || current.endsWith('\n') ? '' : '\n'}${bootstrapTokenEnvLines()}`;
      });
      logger.info(formatCompact({ cmd: 'doctor', op: replacedExisting && fileToken !== undefined ? 'replace_weak_bootstrap_token' : 'add_bootstrap_token', file: '.env' }));
      await restrictToOwner(envFile);
      httpTokenSet = true;
      weak = false;
    }
    if (!consoleInitialized) results.push({
      name: 'HTTP_TOKEN',
      status: httpTokenSet && !weak ? 'ok' : 'warn',
      message: !httpTokenSet
        ? '未设置：Console 尚未初始化时需要初始化令牌（创建首个所有者后失效）；也可运行 zhin console init'
        : weak
          ? `是可猜测的弱值（${environmentToken !== undefined ? '环境变量 HTTP_TOKEN' : '.env'}）：任何人都可能抢先用它创建所有者`
          : '已设置（初始化令牌：仅在创建首个所有者之前有效，之后一律被拒绝）',
      fix: !httpTokenSet
        ? 'zhin doctor --fix 写入随机令牌，或在 .env 添加 HTTP_TOKEN=<随机串>'
        : weak
          ? (environmentToken !== undefined ? '把环境变量 HTTP_TOKEN 换成随机串（如 openssl rand -base64 32）' : 'zhin doctor --fix 换成随机令牌')
          : undefined,
    });

    // 10c. yml 里的明文密钥（ADR 0057 §4）：--fix 移到 .env，配置改为 ${VAR} 引用
    if (existingConfig && !configParseFailed) {
      const configPath = path.join(cwd, existingConfig);
      try {
        const document = (await createConfigDocument(configPath).read()).document;
        let secrets = await findProjectLiteralSecrets(cwd, document);
        let skipped: readonly { path: readonly string[]; reason: string }[] = [];
        if (options.fix && secrets.length > 0) {
          // Same lock / revision check / atomic rename as every other config writer, gateway running or not.
          const fixed = await moveLiteralSecretsToEnv(cwd, configPath);
          for (const item of fixed.moved) {
            logger.info(formatCompact({ cmd: 'doctor', op: item.reused ? 'reuse_env_secret' : 'move_secret_to_env', path: formatConfigSecretPath(item.path), variable: item.variable }));
          }
          skipped = fixed.skipped;
          secrets = await findProjectLiteralSecrets(cwd, (await createConfigDocument(configPath).read()).document);
        }
        results.push(secrets.length === 0
          ? { name: '明文密钥', status: 'ok', message: `${existingConfig} 中的密钥字段都使用 \${VAR} 引用` }
          : {
            name: '明文密钥',
            status: 'warn',
            message: `${formatLiteralConfigSecretWarning(secrets, existingConfig)}${skipped.length ? `；未自动迁移：${skipped.map(item => `${formatConfigSecretPath(item.path)}（${item.reason}）`).join('，')}` : ''}`,
            fix: 'zhin doctor --fix',
          });
      } catch (error) {
        results.push({
          name: '明文密钥',
          status: 'warn',
          message: `无法检查或迁移明文密钥：${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
          fix: '确认配置文件未被其他进程修改后重跑 zhin doctor --fix',
        });
      }
    }

    // 10e. 插话判断（ADR 0066）：yml 里废弃的 minConfidence / mode（--fix 删除），以及运行中实例的迁移结果（只提示一次）
    // 只有运行中实例的迁移记录确认已迁移时，yml 旧键才算不再生效、才允许 --fix 删除（实例未运行、未迁移、迁移失败或已回退时它们仍然生效）
    const ambientClient = await localInstanceClient(cwd).catch(() => undefined);
    const ambientView = await readAmbientJudgeView(ambientClient);
    if (existingConfig && !configParseFailed) {
      try {
        results.push(await checkRetiredAmbientTriggerKeys({ configPath: path.join(cwd, existingConfig), label: existingConfig, fix: options.fix === true,
          ...(ambientView ? { view: ambientView } : {}) }));
      } catch (error) {
        results.push({ name: '插话判断（旧配置项）', status: 'warn', message: `无法检查：${error instanceof Error ? error.message.split('\n')[0] : String(error)}` });
      }
    }
    results.push(...await checkAmbientJudgeMigration({ client: ambientClient, ...(ambientView ? { view: ambientView } : {}), verbose: options.verbose === true }));
    // 10f. 模型服务名称（#1250）：旧版 zhin ai account add 把计划别名 `service` 存成了服务名称
    results.push(...await checkGenericServiceLabels({ client: ambientClient }).catch(() => []));

    // 10d. 管理网关与 Console 初始化状态（ADR 0054）
    if (!gateway) {
      results.push({
        name: '管理网关',
        status: 'ok',
        message: '未运行（zhin start 启动；zhin status 查看）'
      });
    } else {
      results.push({
        name: '管理网关',
        status: gateway.instance.state === 'running' ? 'ok' : 'warn',
        message: `运行中（pid ${gateway.gateway.pid}），实例：${gateway.instance.state}${startFailureSummary(gateway.instance.lastFailure, gateway.instance.state)}`,
        fix: gateway.instance.state === 'running' ? undefined : 'zhin logs 查看实例日志，zhin restart 重启实例'
      });
      results.push({
        name: 'Console 初始化',
        status: gateway.consoleInitialized ? 'ok' : 'warn',
        message: gateway.consoleInitialized
          ? '已初始化（用账号登录；自动化用 API 令牌 ZHIN_CONSOLE_TOKEN）'
          : '尚未创建所有者：初始化令牌（HTTP_TOKEN）只能用来完成初始化',
        fix: gateway.consoleInitialized ? undefined : 'zhin console init，或用初始化令牌打开 Console 完成初始化向导'
      });
    }

    // 10d'. 运行状态（#1250）：网关运行时列出 Console「需要你处理」与读不到的来源；
    // 未运行时读实例的失败记录（.zhin/runtime-failures.json），作为「上次运行」显示。
    if (gateway) {
      const skew = gatewayVersionSkew(gateway.gateway, installedGatewayVersion(cwd));
      if (skew) {
        const [message, restart] = formatGatewayVersionSkew(skew);
        results.push({ name: '网关版本', status: 'warn', message: message!, fix: restart!.trim().replace(/^重启网关：/u, '') });
      }
      const pendingPort = await pendingGatewayPort(cwd, gateway.gateway);
      if (pendingPort) {
        const [message, restart] = formatPendingGatewayPort(pendingPort);
        results.push({ name: '待生效的配置', status: 'warn', message: message!, fix: restart!.trim().replace(/^重启网关：/u, '') });
      }
      if (gateway.instance.state === 'running') results.push(...runtimeHealthResults(await readRuntimeState(cwd)));
    } else {
      results.push(...lastRunResults(cwd));
    }

    // 10e. Console 账号存储 .zhin/gateway.db 与 Console SQL 受限账号（ADR 0059）
    for (const check of await diagnoseGatewayStorage(cwd, { fix: options.fix === true, gatewayRunning: gateway !== undefined })) {
      results.push(check);
    }

    // 10f. 提示缓存：服务长期没有缓存命中而请求前缀相同（#1250，只读 trace 归档）
    for (const check of await diagnosePromptCache(cwd, { loadResolver: () => loadProviderResolver(cwd) })) {
      results.push(check);
    }

    printDoctorResults(results, options.fix === true, asJson);
  });

/** Node.js and pnpm checks; they hold inside or outside a project. */
async function diagnoseEnvironment(): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];
  // 1. 检查运行时版本（Node.js；在 Bun 上运行时检查 Bun 自己的版本）
  const runtime = currentRuntime();
  const requirement = runtime.requirement();
  checks.push({
    name: `${runtime.name} 版本`,
    status: requirement.supported ? 'ok' : 'error',
    message: runtime.id === 'node'
      ? formatNodeRequirementMessage(requirement.found)
      : requirement.supported ? `${requirement.found} (${requirement.range})` : `${requirement.found}（需要 ${requirement.range}）`,
    fix: requirement.supported
      ? undefined
      : runtime.id === 'node'
        ? '请升级 Node.js（>=22.19.0）: https://nodejs.org 或 nvm install 22'
        : `请升级 ${runtime.name}（${requirement.range}），或改用 Node.js >=22.19.0`,
  });

  // 2. 检查 pnpm（可用性与版本，要求 >=9）
  try {
    const { stdout } = await execAsync('pnpm --version');
    const pnpmVersion = stdout.trim();
    const pnpmMajor = parseInt(pnpmVersion.split('.')[0], 10);
    const pnpmOk = Number.isFinite(pnpmMajor) && pnpmMajor >= 9;
    checks.push({
      name: 'pnpm',
      status: pnpmOk ? 'ok' : 'error',
      message: pnpmOk ? `v${pnpmVersion}` : `v${pnpmVersion}（需要 >=9）`,
      fix: pnpmOk ? undefined : 'npm install -g pnpm@latest 或 corepack enable'
    });
  } catch {
    checks.push({
      name: 'pnpm',
      status: 'error',
      message: '未安装',
      fix: 'npm install -g pnpm（或 corepack enable && corepack prepare pnpm@latest --activate）'
    });
  }
  return checks;
}

/** Prints the check list and the closing summary (or structured JSON); exits 1 when an item is an error. */
function printDoctorResults(results: readonly CheckResult[], fix: boolean, asJson = false): void {
  const summary = summarizeDoctorResults(results, fix);
  if (asJson) {
    const counts = {
      ok: results.filter(result => result.status === 'ok').length,
      info: results.filter(result => result.status === 'info').length,
      warn: results.filter(result => result.status === 'warn').length,
      error: results.filter(result => result.status === 'error').length,
    };
    console.log(JSON.stringify({
      ok: summary.level !== 'error',
      level: summary.level,
      counts,
      checks: results,
      summary: summary.lines,
    }, null, 2));
    if (summary.level === 'error') process.exit(1);
    return;
  }
  console.log('');
  for (const result of results) {
    const icon = result.status === 'ok' ? '✅' : result.status === 'info' ? 'ℹ️' : result.status === 'warn' ? '⚠️' : '❌';
    const color = result.status === 'ok' ? chalk.green : result.status === 'info' ? chalk.cyan : result.status === 'warn' ? chalk.yellow : chalk.red;
    console.log(`${icon} ${chalk.bold(result.name)}: ${color(result.message)}`);
    // With --fix, an item --fix handled says so in its message; the others still show how to fix them.
    if (result.fix && (!fix || !isAutoFixNote(result.fix))) {
      console.log(`   ${chalk.gray(fix ? '需手动修复:' : '修复:')} ${chalk.cyan(result.fix)}`);
    }
  }
  console.log('');
  for (const line of summary.lines) {
    const color = summary.level === 'error' ? chalk.red : summary.level === 'warn' ? chalk.yellow : chalk.green;
    console.log(line.startsWith('提示') ? chalk.gray(line) : color(line));
  }
  if (summary.level === 'error') process.exit(1);
}

/**
 * #1250 `doctor-non-project-advice`: the project checks (and `--fix`, which writes files) run at
 * a project root only. Outside a project the first item says so and names the scaffold command;
 * from a sub-directory it names the root. Undefined when `cwd` is a project root.
 */
export function diagnoseProjectLocation(cwd: string, command: readonly string[] = ['zhin', 'doctor']): CheckResult | undefined {
  const root = locateProjectRoot(cwd);
  if (!root) {
    return { name: 'Zhin 项目', status: 'error', message: notAProjectMessage(cwd), fix: `${CREATE_PROJECT_COMMAND}（新建项目），或 cd 到已有项目的根目录再运行 zhin doctor` };
  }
  if (root !== path.resolve(cwd)) {
    return { name: 'Zhin 项目', status: 'error', message: `当前目录不是项目根：项目根在 ${root}`, fix: rerunAtRoot(root, command) };
  }
  const conflict = conflictingConfigMessage(root);
  if (conflict) return { name: '配置文件', status: 'error', message: conflict, fix: '合并为一个 zhin.config.yml（或其他单一配置文件）后重新运行 zhin doctor' };
  return undefined;
}

/** A `fix` text that only says what `--fix` did or will do (`将写入…`, `已补全…`). */
function isAutoFixNote(fix: string): boolean {
  return /^(?:将|已)/u.test(fix);
}

/**
 * The closing lines of `zhin doctor` (#1250): 「所有检查通过」 only when nothing is a warning or an
 * error; with `--fix`, says how many items it fixed and that the remaining ones need a manual
 * step, instead of repeating 「建议修复」 when nothing could be fixed automatically.
 */
export function summarizeDoctorResults(
  results: readonly Pick<CheckResult, 'status' | 'fix'>[],
  fix: boolean,
): { readonly level: 'ok' | 'warn' | 'error'; readonly lines: readonly string[] } {
  const problems = results.filter(result => result.status === 'warn' || result.status === 'error');
  const errors = problems.filter(result => result.status === 'error').length;
  if (problems.length === 0) return { level: 'ok', lines: ['✅ 所有检查通过！'] };
  const level = errors > 0 ? 'error' : 'warn';
  const head = errors > 0 ? `❌ 发现 ${errors} 个严重问题，请修复后再运行` : `⚠️  发现 ${problems.length} 项警告，建议修复以获得最佳体验`;
  if (!fix) return { level, lines: [head, '提示: 运行 zhin doctor --fix 自动修复可修复的问题'] };
  const autoFixed = problems.filter(result => result.fix !== undefined && isAutoFixNote(result.fix)).length;
  const manual = problems.length - autoFixed;
  if (autoFixed === 0) {
    return { level, lines: [head, `以上 ${problems.length} 项都不能自动修复：请按各项「需手动修复」的说明处理`] };
  }
  return { level, lines: [head, `--fix 已处理 ${autoFixed} 项${manual ? `；其余 ${manual} 项需要手动修复（见各项说明）` : '；重跑 zhin doctor 确认'}`] };
}

/**
 * The project's own TypeScript (`node_modules/typescript`), with the range package.json declares
 * (#1250 `doctor-typescript-global`); a global `tsc` on PATH is only mentioned, never reported as
 * the project's version.
 */
export async function diagnoseTypeScript(
  cwd: string,
  pkg: Record<string, any>,
  globalTsc: () => Promise<string | undefined>,
): Promise<CheckResult> {
  const declared: unknown = pkg.devDependencies?.typescript ?? pkg.dependencies?.typescript;
  const declaredText = typeof declared === 'string' ? `，package.json 声明 ${declared}` : '';
  let installed: string | undefined;
  try {
    installed = (JSON.parse(fs.readFileSync(path.join(cwd, 'node_modules', 'typescript', 'package.json'), 'utf8')) as { version?: unknown }).version as string | undefined;
  } catch { installed = undefined; }
  if (typeof installed === 'string') {
    const satisfied = typeof declared === 'string' ? installedSatisfies(installed, declared) : undefined;
    if (satisfied === false) {
      return { name: 'TypeScript', status: 'warn', message: `项目安装的是 ${installed}${declaredText}，不在声明范围内`, fix: 'pnpm install' };
    }
    return { name: 'TypeScript', status: 'ok', message: `${installed}（项目 node_modules${declaredText}）` };
  }
  const global = await globalTsc();
  if (typeof declared === 'string') {
    return { name: 'TypeScript', status: 'warn', message: `package.json 声明了 typescript ${declared}，但 node_modules 中没有安装${global ? `（PATH 上的全局 tsc 是 ${global}，不代表项目版本）` : ''}`, fix: 'pnpm install' };
  }
  if (global) {
    return { name: 'TypeScript', status: 'info', message: `项目未安装 typescript；PATH 上的全局 tsc 是 ${global}，不代表项目使用的版本（需要时 pnpm add typescript）` };
  }
  return { name: 'TypeScript', status: 'warn', message: '未安装', fix: 'pnpm add typescript' };
}

/**
 * Why the instance did not start, as the instance itself said it: the `zhin: …` line a failed start
 * ends with and the lines after it (a Plugin failure adds the `zhin disable` hint). The log tail can
 * reach back into earlier runs, so nothing is reported once ordinary log lines follow.
 */
export function startFailureSummary(failure: { readonly logTail: readonly string[] } | undefined, state: string): string {
  if (!failure || state === 'running') return '';
  const start = failure.logTail.map(line => line.startsWith('zhin: ')).lastIndexOf(true);
  if (start < 0) return '';
  const lines = failure.logTail.slice(start).filter(line => line.trim());
  if (lines.some(line => /^\[\d{4}-\d{2}-\d{2} /u.test(line))) return '';
  const shown = lines.length > 8 ? [...lines.slice(0, 6), '…', lines[lines.length - 1]!] : lines;
  return `\n    ${shown.join('\n    ')}`;
}

/** Doctor results for a running instance: each attention item and each unreadable source is a warning. */
export function runtimeHealthResults(state: RuntimeState): CheckResult[] {
  const results: CheckResult[] = [];
  if (!state.attention.available) {
    results.push({ name: '运行状态', status: 'warn', message: `无法读取 Console「需要你处理」：${state.attention.error}`, fix: 'zhin status 查看网关与实例；zhin logs 查看日志' });
    return results;
  }
  for (const item of state.attention.items) {
    if (item.severity === 'info') {
      results.push({ name: `需要你处理：${item.title}`, status: 'info', message: item.detail || item.kind });
      continue;
    }
    results.push({ name: `需要你处理：${item.title}`, status: 'warn', message: item.detail || item.kind, fix: '在 Console「需要你处理」中处理（zhin status 查看账号与 MCP 状态）' });
  }
  for (const source of state.attention.unavailable) {
    results.push({ name: '运行状态', status: 'warn', message: `来源「${source.source}」暂时无法读取${source.reason ? `（${source.reason}）` : ''}，待处理列表可能不完整`, fix: 'zhin logs 查看实例日志' });
  }
  if (state.attention.items.length === 0 && state.attention.unavailable.length === 0) {
    results.push({ name: '运行状态', status: 'ok', message: 'Console「需要你处理」为空' });
  }
  return results;
}

/**
 * Without a running gateway: the failures recorded during the last run in
 * `.zhin/runtime-failures.json` (written by zhin.js's `RuntimeFailureJournal`,
 * `src/instance/console/runtime-failures.ts`, #1270 batch 14). No file, no results.
 */
export function lastRunResults(cwd: string): CheckResult[] {
  const journal = readRuntimeFailureJournal(cwd);
  if (!journal) return [];
  if ('error' in journal) return [{ name: '上次运行', status: 'warn', message: `无法读取 ${RUNTIME_FAILURES_FILE}：${journal.error}` }];
  return journal.entries.map(entry => ({
    name: '上次运行', status: 'warn' as const, message: formatRecordedFailure(entry), fix: 'zhin start 启动后用 zhin status 确认是否恢复；zhin logs 查看详情',
  }));
}

/** 从 YAML/JSON 解析错误中提取行号（yaml 的 YAMLParseError 带 linePos，其余从 message 正则兜底） */
function extractConfigErrorLine(err: unknown): number | null {
  const linePos = (err as { linePos?: Array<{ line: number }> } | null)?.linePos;
  if (Array.isArray(linePos) && linePos[0]?.line) return linePos[0].line;
  const message = err instanceof Error ? err.message : String(err);
  const match = /line (\d+)/i.exec(message) ?? /at line (\d+)/i.exec(message);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * `http.port` as the gateway resolves it at startup: `${VAR}` expanded from the process environment
 * and the project's `.env` layers, validated (1–65535). `port` is undefined when not configured.
 */
export async function resolveEffectiveHttpPort(
  cwd: string,
  configFile: string,
  environment = process.env.NODE_ENV === 'production' ? 'production' : 'development',
): Promise<{ status: 'ok'; port: number | undefined; tls?: boolean; host?: string } | { status: 'invalid'; message: string }> {
  try {
    const layers = await loadRuntimeEnvironmentLayers(cwd, environment);
    const http = await resolveHttpConfig(createConfigDocument(path.join(cwd, configFile)), layers.environments?.[environment], cwd);
    return { status: 'ok', port: http.port, ...(http.tls ? { tls: true } : {}), ...(typeof http.host === 'string' ? { host: http.host } : {}) };
  } catch (error) {
    if (error instanceof InvalidHttpPortError) return { status: 'invalid', message: `${error.message}；网关会拒绝启动` };
    // Other http.* problems (TLS files, listeners) are not this check's business.
    return { status: 'ok', port: undefined };
  }
}

export async function createDefaultConfig(cwd: string): Promise<void> {
  // 新 Plugin Runtime 形态：plugins 为 instanceKey → 配置 映射；
  // Console Host 由 CLI composition root 装配，无需 host-router/host-api 插件
  const configContent = `configVersion: 2
plugins:
  sandbox: '@zhin.js/adapter-sandbox'
disable_plugins: []
sandbox:
  commandPrefix: /
http:
  token: \${HTTP_TOKEN}
  corsOrigins:
    - "${CONSOLE_URL}"
`;
  await withDependencyTransactionLock(cwd, () => fs.writeFile(path.join(cwd, 'zhin.config.yml'), configContent));
}

async function createMissingBootstrapFiles(cwd: string, files: string[]): Promise<void> {
  const templates: Record<string, string> = {
    'SOUL.md': `# Soul\n\n我是一个能力出众、行动导向的 AI 助手。\n`,
    'TOOLS.md': `# Tools Guide\n\n## 工具使用原则\n\n- 低风险操作：直接调用\n- 高风险操作：简要说明理由\n`,
    'AGENTS.md': `# Agent Memory\n\n这是一个长期记忆文件，用于记录重要信息。\n`,
    'BOT.md': `# Agent Memory\n\n机器人的指令与长期记忆文件，用于记录重要信息。\n`
  };
  
  for (const file of files) {
    if (templates[file]) {
      await fs.writeFile(path.join(cwd, file), templates[file]);
    }
  }
}

/** `NAME=value` on one line (`[ \t]` only: an empty value never borrows the next line). */
const ENV_ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$/u;

/**
 * The value of `name` in `.env` text (quotes and trailing comments stripped), or undefined when
 * unset / empty. The last assignment wins, as when dotenv loads the file.
 */
export function readEnvValue(content: string, name: string): string | undefined {
  let found: string | undefined;
  for (const line of content.split(/\r?\n/u)) {
    const match = ENV_ASSIGNMENT.exec(line);
    if (!match || match[1] !== name) continue;
    let value = match[2]!.trim();
    const quoted = /^(['"])(.*)\1$/u.exec(value);
    if (quoted) value = quoted[2]!;
    else value = value.replace(/[ \t]+#.*$/u, '');
    found = value === '' ? undefined : value;
  }
  return found;
}

/** Puts `line` in place of the first `name=` assignment and drops later ones; undefined when there is none. */
function replaceEnvAssignment(content: string, name: string, line: string): string | undefined {
  const lines = content.split('\n');
  let replaced = false;
  const next: string[] = [];
  for (const current of lines) {
    const match = ENV_ASSIGNMENT.exec(current.replace(/\r$/u, ''));
    if (match?.[1] === name) {
      if (!replaced) next.push(line);
      replaced = true;
      continue;
    }
    next.push(current);
  }
  return replaced ? next.join('\n') : undefined;
}

/** Placeholder and well-known values a bootstrap token must not have. */
const WEAK_BOOTSTRAP_TOKENS: ReadonlySet<string> = new Set([
  'change-me', 'changeme', 'change_me', 'zhin-local-token', 'zhin-demo', 'zhin', 'token', 'secret',
  'password', 'admin', 'test', 'test-token', 'dev', 'demo', '123456', '12345678', 'your-token', 'xxx',
]);

/** A guessable bootstrap token: a known placeholder, a `change-me…` template value, or under 16 characters. */
export function isWeakBootstrapToken(value: string): boolean {
  const token = value.trim().toLowerCase();
  if (WEAK_BOOTSTRAP_TOKENS.has(token)) return true;
  if (/^(?:change[-_]?me|your[-_]|<)/u.test(token)) return true;
  return token.length < 16;
}

/** Mode 0600 for a file holding secrets (no-op on Windows, where modes do not apply). */
async function restrictToOwner(file: string): Promise<void> {
  if (process.platform === 'win32') return;
  await fs.chmod(file, 0o600).catch(() => undefined);
}

/** `.env` lines with a fresh random bootstrap token (32 bytes, base64url). */
export function bootstrapTokenEnvLines(): string {
  return `# Console 初始化令牌：只在创建首个所有者之前有效（zhin console init 或 Console 初始化向导）\nHTTP_TOKEN=${randomBytes(32).toString('base64url')}\n`;
}

/**
 * `package.json` and the root config file are restored by a failing dependency transaction's
 * rollback: write them under its lock, so a running transaction refuses the fix instead of undoing it.
 */
async function mergeManifestDependencies(cwd: string, deps: Parameters<typeof mergeDependenciesIntoPackageJson>[1]): Promise<boolean> {
  try {
    return await withDependencyTransactionLock(cwd, () => mergeDependenciesIntoPackageJson(cwd, deps));
  } catch (error) {
    // Refused (package.json unchanged): say why here, so the check that asked for the fix goes on
    // instead of reporting an unreadable configuration.
    if (!(error instanceof Error && error.message.startsWith(DEPENDENCY_TRANSACTION_BUSY_MESSAGE))) throw error;
    logger.warn(`未写入 package.json（${Object.keys(deps).join(', ')}）：${error.message}`);
    process.exitCode = 1;
    return false;
  }
}
