import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { dateType } from './columns';

/**
 * pending          - initialised with Paystack, awaiting payment
 * success          - paid and tickets issued
 * failed           - Paystack reported failure/abandoned
 * refund_required  - paid, but the event sold out before fulfilment; needs a manual refund
 */
export type PaymentStatus = 'pending' | 'success' | 'failed' | 'refund_required';

@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column()
  reference: string;

  @Index()
  @Column()
  userId: string;

  @Index()
  @Column()
  eventId: string;

  @Column({ type: 'integer' })
  quantity: number;

  /** Total amount in kobo. */
  @Column({ type: 'integer' })
  amountKobo: number;

  @Column({ type: 'varchar', default: 'NGN' })
  currency: string;

  @Column({ type: 'varchar', default: 'pending' })
  status: PaymentStatus;

  @Column({ type: 'varchar', nullable: true })
  authorizationUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  accessCode: string | null;

  @Column({ type: 'varchar', nullable: true })
  channel: string | null;

  @Column({ type: dateType, nullable: true })
  paidAt: Date | null;

  @CreateDateColumn({ type: dateType })
  createdAt: Date;
}
