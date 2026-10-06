import { Module } from '@nestjs/common';
import { MantOrdenesModule } from '../ordenes/mant-ordenes.module';
import { MantPreventivoController } from './mant-preventivo.controller';
import { MantPreventivoService } from './mant-preventivo.service';

@Module({
  imports: [MantOrdenesModule],
  controllers: [MantPreventivoController],
  providers: [MantPreventivoService],
  exports: [MantPreventivoService],
})
export class MantPreventivoModule {}
