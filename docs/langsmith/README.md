# LangSmith in Signal

- [Architecture](./ARCHITECTURE.md)
- [Setup](./SETUP.md) — includes the exact offline synthetic smoke command
- [Debugging failed agents](./DEBUGGING.md)
- [Experiments & editorial quality](./EXPERIMENTS.md)
- [Instrumentation coverage](./COVERAGE.md)
- [Pricing & operational costs](./COSTS.md)

Offline synthetic smoke (no OpenAI / Tavily / live LangSmith):

```bash
pnpm --filter @signal/llm langsmith:smoke
```
