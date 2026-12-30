# Use the Node official image
FROM node:26-alpine AS base

# Node 25 and later no longer bundle corepack; it reads the pnpm version from package.json.
RUN npm install --global corepack && corepack enable

# Create and change to the app directory
WORKDIR /app

# Copy package files
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node:node worker/package.json ./worker/

# Install packages
RUN pnpm install --frozen-lockfile

# Copy the rest of the code
COPY --chown=node:node . ./

# Build
RUN pnpm build

# Use non-root user
USER node

###################
# DEVELOPMENT
###################
FROM base AS development

# Start the development server, which reads data/ when it starts
CMD ["pnpm", "start:dev"]

###################
# PRODUCTION
###################
FROM base AS production

# Start the production server, which reads data/ when it starts
CMD ["pnpm", "start"]
