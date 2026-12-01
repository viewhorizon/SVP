import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DatabaseModule } from './database.module';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import { HealthController } from './health.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, HealthController],
  providers: [AuthService, FirebaseAuthGuard],
})
export class AppModule {}
