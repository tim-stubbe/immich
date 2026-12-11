import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { CategoryResponseDto } from 'src/dtos/category.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { CategoryService } from 'src/services/category.service.js';

@ApiTags(ApiTag.Categories)
@Controller('categories')
export class CategoryController {
  constructor(private service: CategoryService) {}

  @Get()
  @Authenticated({ permission: Permission.AssetRead })
  @Endpoint({
    summary: 'Retrieve explore categories',
    description:
      'Retrieve the smart-search (CLIP) categories shown on the explore page, including cached counts and thumbnails.',
    history: new HistoryBuilder().added('v1').beta('v1').stable('v2'),
  })
  getAllCategories(@Auth() auth: AuthDto): Promise<CategoryResponseDto[]> {
    return this.service.getAllWithCache(auth);
  }
}
