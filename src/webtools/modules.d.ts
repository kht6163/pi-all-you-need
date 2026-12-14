// (Stage 12.4g) The extraction packages that ship no types: the little ./html.ts uses of them.
declare module "turndown" {
  type Rule = { filter: string | string[] | ((node: any, options: any) => boolean); replacement: (content: string, node: any, options: any) => string };
  export default class TurndownService {
    constructor(options?: Record<string, unknown>);
    use(plugin: (service: TurndownService) => void): this;
    addRule(key: string, rule: Rule): this;
    turndown(html: string | object): string;
  }
}
declare module "@joplin/turndown-plugin-gfm" {
  export const gfm: (service: any) => void;
}
