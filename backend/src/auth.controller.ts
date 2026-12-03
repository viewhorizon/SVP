import { Body, Controller, Get, NotFoundException, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import type { AuthenticatedRequest } from './middleware/requireAuth';

@Controller('api/auth')
@UseGuards(FirebaseAuthGuard)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('profile')
  async getProfile(@Req() request: AuthenticatedRequest) {
    const identity = request.authIdentity;
    if (!identity) throw new UnauthorizedException('Identidad no verificada');
    const profile = await this.authService.findProfile(identity);
    if (!profile) throw new NotFoundException('Perfil no registrado');
    return { profile };
  }

  @Post('profile')
  async createProfile(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const identity = request.authIdentity;
    if (!identity) throw new UnauthorizedException('Identidad no verificada');
    const profile = await this.authService.createProfile(identity, body);
    return { profile };
  }
}
