# SPDX-License-Identifier: EUPL-1.2

variable "name" {
  description = "Name of this Society4 instance (used for the server and firewall names)."
  type        = string
  default     = "society4-be"
}

variable "allowed_locations" {
  description = <<-EOT
    Where this instance may run. This is an instance setting: the Belgian instance requires the EU.
    A fork for another region sets its own list here (for example ["ash", "hil"] for the US).
  EOT
  type        = list(string)
  default     = ["fsn1", "nbg1", "hel1"] # Hetzner's EU locations
}

variable "location" {
  description = "Hetzner location. Must be one of allowed_locations."
  type        = string
  default     = "fsn1"
}

variable "server_type" {
  description = "Server size. cx33 (4 vCPU, 8 GB) fits the login, backbone and database within about EUR 20 a month with backups."
  type        = string
  default     = "cx33"
}

variable "ssh_public_key" {
  description = "Your SSH public key (contents of ~/.ssh/id_ed25519.pub). Only this key can log in."
  type        = string
}

variable "ssh_allowed_ips" {
  description = "Addresses that may use SSH. Narrow this to your own address if you can."
  type        = list(string)
  default     = ["0.0.0.0/0", "::/0"]
}

variable "repo_url" {
  description = "The Society4 repository the server runs."
  type        = string
  default     = "https://github.com/geoffrey-vanmeirhaeghe/society4.git"
}
