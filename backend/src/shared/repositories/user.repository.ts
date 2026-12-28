import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';

export interface CreateUserInput {
  username: string;
  email: string;
  passwordHash: string;
}

export interface UpdateUserProfileInput {
  username?: string;
  avatarUrl?: string | null;
}

@Injectable()
export class UserRepository {
  constructor(
    @InjectRepository(User)
    private readonly ormRepository: Repository<User>,
  ) {}

  findById(userId: string): Promise<User | null> {
    return this.ormRepository.findOne({ where: { id: userId } });
  }

  findByEmail(normalizedEmail: string): Promise<User | null> {
    return this.ormRepository.findOne({ where: { email: normalizedEmail } });
  }

  findByUsername(username: string): Promise<User | null> {
    return this.ormRepository.findOne({ where: { username } });
  }

  existsByAvatarUrl(avatarUrl: string): Promise<boolean> {
    return this.ormRepository.exists({ where: { avatarUrl } });
  }

  findByEmailWithPasswordHash(normalizedEmail: string): Promise<User | null> {
    return this.ormRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email: normalizedEmail })
      .getOne();
  }

  findByUsernameWithPasswordHash(username: string): Promise<User | null> {
    return this.ormRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.username = :username', { username })
      .getOne();
  }

  async createUser(input: CreateUserInput): Promise<User> {
    const newUser = this.ormRepository.create({
      username: input.username,
      email: input.email,
      passwordHash: input.passwordHash,
      avatarUrl: null,
    });
    const savedUser = await this.ormRepository.save(newUser);
    return this.findById(savedUser.id) as Promise<User>;
  }

  async updateProfile(
    userId: string,
    input: UpdateUserProfileInput,
  ): Promise<User | null> {
    const updateFields: Partial<User> = {};
    if (input.username !== undefined) {
      updateFields.username = input.username;
    }
    if (input.avatarUrl !== undefined) {
      updateFields.avatarUrl = input.avatarUrl;
    }

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update({ id: userId }, updateFields);
    }

    return this.findById(userId);
  }
}
