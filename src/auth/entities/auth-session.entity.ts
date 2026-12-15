import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { User } from '../../database/entities/user.entity';
import { BaseEntity } from '../../database/entities/base.entity';

@Entity('auth_sessions')
export class AuthSession extends BaseEntity {
  @Column({ type: 'uuid' })
  @Index('idx_auth_sessions_user')
  userId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'auth_sessions_userId_fkey' })
  user: User;

  @Column({ type: 'varchar', length: 64 })
  tokenHash: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'boolean', default: false })
  rememberMe: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;
}
