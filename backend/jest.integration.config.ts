import type { Config } from 'jest';

const integrationConfig: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  roots: ['<rootDir>/test/integration'],
  testRegex: '.*\\.int-spec\\.ts$',
  setupFiles: ['<rootDir>/test/helpers/env-loader.helper.ts'],
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  transformIgnorePatterns: ['node_modules/(?!@nestjs/jwt/)'],
  testEnvironment: 'node',
  testTimeout: 30_000,
  maxWorkers: 1,
  clearMocks: true,
};

export default integrationConfig;
