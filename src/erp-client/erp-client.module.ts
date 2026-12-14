import { Global, Module } from '@nestjs/common';
import { ErpNextClientService } from './erpnext-client.service';

@Global()
@Module({
  providers: [ErpNextClientService],
  exports: [ErpNextClientService],
})
export class ErpClientModule {}
