import {
  renderTemplatePaths,
  componentHostToken,
  type ComponentHost,
  type RootResourceInstaller,
  type TemplateContext,
} from '@zhin.js/kernel';

function createComponentHost(): ComponentHost {
  return {
    compileTemplate(text: string, context: TemplateContext): string {
      return renderTemplatePaths(text, { ...context });
    },
  };
}

export function installComponentHost(): RootResourceInstaller {
  return ({ resources }) => {
    resources.provide(componentHostToken, createComponentHost());
  };
}
