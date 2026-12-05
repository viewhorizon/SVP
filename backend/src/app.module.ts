import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DatabaseModule } from './database.module';
import { HealthController } from './health.controller';
import { SupabaseAuthGuard } from './supabase-auth.guard';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, HealthController],
  providers: [AuthService, SupabaseAuthGuard],
})
export class AppModule {}
