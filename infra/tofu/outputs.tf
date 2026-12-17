# SPDX-License-Identifier: EUPL-1.2

output "ipv4" {
  description = "Point login.<domain> and api.<domain> here (A records)."
  value       = hcloud_server.backbone.ipv4_address
}

output "ipv6" {
  description = "And here (AAAA records)."
  value       = hcloud_server.backbone.ipv6_address
}

output "ssh" {
  value = "ssh root@${hcloud_server.backbone.ipv4_address}"
}
