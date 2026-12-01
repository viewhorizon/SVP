import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Post,
  Body,
  Headers,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { FirebaseAuthGuard } from './firebase-auth.guard';
import { verifyFirebaseToken, type AuthenticatedRequest } from './middleware/requireAuth';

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

  @Post('link')
  async linkAccounts(
    @Req() request: AuthenticatedRequest,
    @Headers('x-firebase-token') firebaseTokenHeader: string | string[] | undefined,
  ) {
    const supabaseIdentity = request.authIdentity;
    if (!supabaseIdentity || supabaseIdentity.provider !== 'supabase') {
      throw new ForbiddenException('Inicia sesión con Supabase para vincular la cuenta');
    }

    const firebaseToken = Array.isArray(firebaseTokenHeader) ? firebaseTokenHeader[0] : firebaseTokenHeader;
    if (!firebaseToken?.trim()) throw new BadRequestException('Falta la sesión verificada de Firebase');

    let firebaseIdentity;
    try {
      firebaseIdentity = await verifyFirebaseToken(firebaseToken.trim());
    } catch {
      throw new UnauthorizedException('La sesión de Firebase no es válida');
    }

    const profile = await this.authService.linkAccounts(firebaseIdentity, supabaseIdentity);
    return { profile };
  }
}
