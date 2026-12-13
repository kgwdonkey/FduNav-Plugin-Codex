# FduNav Desktop UI resources

The four original CSS files in this directory are distributed unmodified from CPJiNan/FduNav-Desktop, under the upstream GNU Affero General Public License version 3 included here as LICENSE. Copyright belongs to the FduNav Desktop contributors.

The generated host.json records the upstream Git commit. It extracts the reset, chevron and refresh SVG paths from src/renderer/src/Icon.tsx and field metadata from src/renderer/src/LlmPanel.tsx, plus limits and default text from src/shared/llm.ts and src/shared/llm-prompts.ts. The extracted material retains its upstream terms.

The ChatGPT service icon in ../mark.svg is the unmodified favicon from https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon.6a33781f61.svg. The ChatGPT name and mark belong to OpenAI, see https://openai.com/brand/. They identify the sign-in service. This plugin is independently developed.

Source is available at https://github.com/CPJiNan/FduNav-Desktop. To reproduce the selection from a trusted checkout of the recorded revision, run tools/sync-native.mjs from the plugin repository with FDUNAV_ROOT set. Review applicable license and corresponding-source requirements before distribution.
