/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  transformIgnorePatterns: ['node_modules/(?!@nestjs/jwt/)'],
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    '!**/*.entity.ts',
    '!**/*.dto.ts',
    '!**/*.module.ts',
    '!main.ts',
    '!database/**',
  ],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};
