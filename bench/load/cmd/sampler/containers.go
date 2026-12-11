package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"time"
)

// The CPU time and memory of each container of the compose project, from the Docker Engine API's stats stream, about
// once a second each: cumulative CPU nanoseconds, and memory as `docker stats` counts it, without the page cache the
// kernel can drop.

type containerSample struct {
	service string
	at      time.Time
	cpuNs   uint64
	memory  uint64
}

type docker struct{ client *http.Client }

func newDocker(socket string) docker {
	dial := func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}
	return docker{client: &http.Client{Transport: &http.Transport{DialContext: dial}}}
}

func (d docker) get(ctx context.Context, path string) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, "GET", "http://docker"+path, nil)
	if err != nil {
		return nil, err
	}
	response, err := d.client.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != 200 {
		response.Body.Close()
		return nil, fmt.Errorf("GET %s answered %d", path, response.StatusCode)
	}
	return response, nil
}

// running answers the project's running containers' ids, by their service.
func (d docker) running(ctx context.Context, project string) (map[string]string, error) {
	filters, err := json.Marshal(map[string][]string{"label": {"com.docker.compose.project=" + project}})
	if err != nil {
		return nil, err
	}
	response, err := d.get(ctx, "/containers/json?filters="+url.QueryEscape(string(filters)))
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	var containers []struct {
		ID     string            `json:"Id"`
		Labels map[string]string `json:"Labels"`
	}
	if err := json.NewDecoder(response.Body).Decode(&containers); err != nil {
		return nil, err
	}
	services := map[string]string{}
	for _, c := range containers {
		services[c.ID] = c.Labels["com.docker.compose.service"]
	}
	return services, nil
}

// follow sends the container's samples to `samples` until it stops or `ctx` ends.
func (d docker) follow(ctx context.Context, id, service string, samples chan<- containerSample) error {
	response, err := d.get(ctx, "/containers/"+id+"/stats?stream=true")
	if err != nil {
		return err
	}
	defer response.Body.Close()
	decoder := json.NewDecoder(response.Body)
	for {
		var stats struct {
			Read     time.Time `json:"read"`
			CPUStats struct {
				CPUUsage struct {
					TotalUsage uint64 `json:"total_usage"`
				} `json:"cpu_usage"`
			} `json:"cpu_stats"`
			MemoryStats struct {
				Usage uint64            `json:"usage"`
				Stats map[string]uint64 `json:"stats"`
			} `json:"memory_stats"`
		}
		if err := decoder.Decode(&stats); err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		// A stopped container's last sample has no reading.
		if stats.MemoryStats.Usage == 0 {
			return nil
		}
		memory := stats.MemoryStats.Usage - min(stats.MemoryStats.Stats["inactive_file"], stats.MemoryStats.Usage)
		samples <- containerSample{service: service, at: stats.Read, cpuNs: stats.CPUStats.CPUUsage.TotalUsage, memory: memory}
	}
}
