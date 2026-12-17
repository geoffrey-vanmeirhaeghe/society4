# SPDX-License-Identifier: EUPL-1.2

variable "name" {
  description = "Name of this Society4 instance (used for the server and firewall names)."
  type        = string
  default     = "society4-be"
}

variable "location" {
  description = "Hetzner location. The Belgian instance must stay in the EU: fsn1, nbg1 (Germany) or hel1 (Finland)."
  type        = string
  default     = "fsn1"
  validation {
    condition     = contains(["fsn1", "nbg1", "hel1"], var.location)
    error_message = "Pick an EU location: fsn1, nbg1 or hel1."
  }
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
