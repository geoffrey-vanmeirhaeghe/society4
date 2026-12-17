# SPDX-License-Identifier: EUPL-1.2
terraform {
  required_version = ">= 1.8"
  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "~> 1.60"
    }
  }
}

# The token comes from the HCLOUD_TOKEN environment variable (Hetzner console > project > Security > API tokens).
provider "hcloud" {}
