// (Stage 8.1b, D414) The build's virtual module (src/web-build.ts webPlugin): imports every web/features/<name>/index.ts,
// names in byte order. Nothing is exported; importing it registers the features.
declare module "virtual:features" {}
