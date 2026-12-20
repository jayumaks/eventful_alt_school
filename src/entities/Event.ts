import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { dateType } from './columns';

@Entity('events')
export class Event {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  creatorId: string;

  @Column()
  title: string;

  @Column({ type: 'text' })
  description: string;

  @Index()
  @Column({ type: 'varchar', default: 'other' })
  category: string;

  @Column()
  venue: string;

  @Index()
  @Column({ type: dateType })
  startsAt: Date;

  @Column({ type: dateType, nullable: true })
  endsAt: Date | null;

  /** Ticket price in kobo (1 NGN = 100 kobo). 0 means a free event. */
  @Column({ type: 'integer', default: 0 })
  priceKobo: number;

  @Column({ type: 'varchar', default: 'NGN' })
  currency: string;

  @Column({ type: 'integer' })
  capacity: number;

  @Column({ type: 'integer', default: 0 })
  ticketsSold: number;

  /** Creator-defined reminders, expressed as "minutes before the event starts". */
  @Column({ type: 'simple-json' })
  reminderOffsetsMinutes: number[];

  @Column({ type: 'varchar', nullable: true })
  imageUrl: string | null;

  @CreateDateColumn({ type: dateType })
  createdAt: Date;

  @UpdateDateColumn({ type: dateType })
  updatedAt: Date;
}
