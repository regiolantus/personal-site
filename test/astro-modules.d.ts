// plain tsc cannot read .astro files (astro check can); type their default
// export as whatever the container api renders.
declare module "*.astro" {
  import type { experimental_AstroContainer } from "astro/container";
  const component: Parameters<experimental_AstroContainer["renderToString"]>[0];
  export default component;
}
