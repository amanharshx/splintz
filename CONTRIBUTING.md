# Contributing

Thanks for wanting to contribute! Here's how to get started.

## Setup

```bash
# Clone the repo
git clone https://github.com/amanharshx/splintz.git
cd splintz

# Install dependencies
bun install

# Copy env and fill in your credentials
cp .env.example .env

# Run the bot
bun run dev
```

## Development

```bash
bun run dev          # Start with hot reload
bun run typecheck    # Type check
```

## Pull Requests

1. Fork the repo and create a branch from `main`
2. Make your changes
3. Run `bun run typecheck` to make sure there are no errors
4. Open a PR with a clear description of what you changed and why

## Guidelines

- Keep changes focused — one feature or fix per PR
- Follow the existing code style
- Don't commit `.env` or any secrets
- Test your changes with a real Spotify account if possible

## Issues

- Use the bug report or feature request templates
- Check existing issues before opening a new one

## Questions?

Open a [discussion](https://github.com/amanharshx/splintz/discussions) or reach out in an issue.
