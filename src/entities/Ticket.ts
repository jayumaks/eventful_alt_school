import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { dateType } from './columns';

export type TicketStatus = 'valid' | 'used';

@Entity('tickets')
export class Ticket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  eventId: string;

  @Index()
  @Column()
  userId: string;

  @Column()
  paymentId: string;

  @Column({ type: 'varchar', default: 'valid' })
  status: TicketStatus;

  /** Set when the QR code was successfully scanned at the door. */
  @Column({ type: dateType, nullable: true })
  scannedAt: Date | null;

  @CreateDateColumn({ type: dateType })
  createdAt: Date;
}
