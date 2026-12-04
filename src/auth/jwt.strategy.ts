import { requireEnv } from '../config/environment';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireEnv('JWT_SECRET'), // Use variável de ambiente
    });
  }

  async validate(payload: any) {
    if (!Number.isSafeInteger(payload?.sub) || payload.sub <= 0) throw new UnauthorizedException();
    return { userId: payload.sub, username: payload.username };
  }
}
