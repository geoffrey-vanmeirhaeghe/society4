# SPDX-License-Identifier: EUPL-1.2
# One small EU server for the Society4 backbone, with a firewall and daily backups.
# No secrets here: they are made on the server itself (infra/make-env.mjs) and never leave it.

resource "hcloud_ssh_key" "admin" {
  name       = "${var.name}-admin"
  public_key = var.ssh_public_key
}

resource "hcloud_firewall" "backbone" {
  name = var.name

  rule {
    description = "SSH"
    direction   = "in"
    protocol    = "tcp"
    port        = "22"
    source_ips  = var.ssh_allowed_ips
  }
  rule {
    description = "http (redirects to https, and certificate checks)"
    direction   = "in"
    protocol    = "tcp"
    port        = "80"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }
  rule {
    description = "https"
    direction   = "in"
    protocol    = "tcp"
    port        = "443"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }
  rule {
    description = "https over QUIC"
    direction   = "in"
    protocol    = "udp"
    port        = "443"
    source_ips  = ["0.0.0.0/0", "::/0"]
  }
}

resource "hcloud_server" "backbone" {
  name         = var.name
  server_type  = var.server_type
  image        = "ubuntu-24.04"
  location     = var.location
  ssh_keys     = [hcloud_ssh_key.admin.id]
  firewall_ids = [hcloud_firewall.backbone.id]
  backups      = true # daily snapshots, 7 kept (+20% of the server price)
  user_data    = templatefile("${path.module}/cloud-init.yaml", { repo_url = var.repo_url })

  public_net {
    ipv4_enabled = true
    ipv6_enabled = true
  }

  labels = {
    app = "society4"
  }

  lifecycle {
    # Changing the start-up script later must not rebuild the server (and lose its data).
    ignore_changes = [user_data, ssh_keys]
  }
}
