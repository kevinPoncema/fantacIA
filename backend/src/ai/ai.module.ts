import { Module } from '@nestjs/common';

// AiModule permanece stateless: no importa TypeORM ni módulos de dominio.
@Module({})
export class AiModule {}
