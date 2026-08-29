import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AdminStateService } from '../../services/admin-state.service';
import { HeaderService } from '../../services/header.service';

@Component({
  selector: 'app-admin-wards',
  standalone: true,
  imports: [MatProgressSpinnerModule],
  templateUrl: './admin-wards.html',
  styleUrl: './admin-wards.css'
})
export class AdminWards implements OnInit {
  constructor(
    readonly state: AdminStateService,
    private readonly headerService: HeaderService,
    private readonly router: Router
  ) {}

  ngOnInit() { this.headerService.setTitle('WARD BREAKDOWN'); }

  // Sets the shared ward filter (read by AdminSubmissions via AdminStateService,
  // same as the sidebar's ward dropdown) and hands the quick filter along as
  // router state — same pattern Overview's Urgent tile already uses.
  viewSubmissions(wardName: string, quickFilter: string) {
    this.state.setFilter(wardName);
    this.router.navigate(['/admin/submissions'], { state: { quickFilter } });
  }
}
