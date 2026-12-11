package main

import (
	"encoding/csv"
	"os"
)

// A CSV file written row by row as samples come, kept by the first error, which `close` answers.

type csvFile struct {
	file   *os.File
	out    *csv.Writer
	failed error
}

func newCSV(path string, header ...string) (*csvFile, error) {
	file, err := os.Create(path)
	if err != nil {
		return nil, err
	}
	f := &csvFile{file: file, out: csv.NewWriter(file)}
	f.write(header...)
	return f, nil
}

func (f *csvFile) write(fields ...string) {
	if f.out == nil {
		return
	}
	if err := f.out.Write(fields); err != nil && f.failed == nil {
		f.failed = err
	}
}

// close answers the file's first error, such as one opening it, which left nothing to close.
func (f *csvFile) close() error {
	if f.file == nil {
		return f.failed
	}
	f.out.Flush()
	if err := f.out.Error(); err != nil && f.failed == nil {
		f.failed = err
	}
	if err := f.file.Close(); err != nil && f.failed == nil {
		f.failed = err
	}
	return f.failed
}
