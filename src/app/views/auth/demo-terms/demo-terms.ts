import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { MatCardModule } from '@angular/material/card';

/**
 * Version of the demo Terms & Conditions. Sent with every registration and
 * recorded in demo_audit_log, so bump it (and LAST_UPDATED) whenever the text changes.
 */
export const DEMO_TERMS_VERSION = '2026-12-19';
const LAST_UPDATED = '19 December 2026';

@Component({
  selector: 'app-demo-terms',
  standalone: true,
  imports: [CommonModule, RouterLink, MatCardModule],
  templateUrl: './demo-terms.html',
  styleUrl: './demo-terms.css',
})
export class DemoTerms implements OnInit {
  readonly lastUpdated = LAST_UPDATED;
  readonly version = DEMO_TERMS_VERSION;

  constructor(private readonly title: Title) {}

  ngOnInit(): void {
    this.title.setTitle('WellCentricPulse : Demo account Terms & Conditions');
  }
}
